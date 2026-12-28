package io.mcgemini.bridge.core;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.time.Duration;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/**
 * Zero-dependency JDK 17+ WebSocket client speaking mc-gemini-mod-bridge v1.
 * Shared across Fabric (1.19.2–1.21.4), Forge (1.19.2–1.20.1), and NeoForge (1.20.4–1.21.4).
 */
public final class BridgeWsClient {
    private static final Gson GSON = new Gson();

    private final BridgeConfig config;
    private final Runnable onConnected;
    private final Runnable onDisconnected;
    private final Consumer<JsonObject> messageHandler;
    private final Consumer<String> logger;
    private final HttpClient httpClient;
    private final ScheduledExecutorService scheduler;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicBoolean reconnectScheduled = new AtomicBoolean(false);
    private final AtomicBoolean offlineLogged = new AtomicBoolean(false);
    private volatile int consecutiveFailures = 0;
    private volatile WebSocket socket;

    public BridgeWsClient(
            BridgeConfig config,
            Runnable onConnected,
            Consumer<JsonObject> messageHandler,
            Consumer<String> logger
    ) {
        this(config, onConnected, null, messageHandler, logger);
    }

    public BridgeWsClient(
            BridgeConfig config,
            Runnable onConnected,
            Runnable onDisconnected,
            Consumer<JsonObject> messageHandler,
            Consumer<String> logger
    ) {
        this.config = config;
        this.onConnected = onConnected;
        this.onDisconnected = onDisconnected;
        this.messageHandler = messageHandler;
        this.logger = logger != null ? logger : System.out::println;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .build();
        this.scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "mc-gemini-bridge-ws");
            t.setDaemon(true);
            return t;
        });
    }

    public void start() {
        if (running.compareAndSet(false, true)) {
            connectNow();
        }
    }

    public void stop() {
        running.set(false);
        reconnectScheduled.set(false);
        WebSocket ws = this.socket;
        this.socket = null;
        if (ws != null) {
            try {
                ws.sendClose(WebSocket.NORMAL_CLOSURE, "Server stopping");
            } catch (Exception ignored) {
                // ignore
            }
        }
        scheduler.shutdownNow();
    }

    public boolean isConnected() {
        return socket != null && !socket.isOutputClosed();
    }

    public void sendJson(JsonObject obj) {
        WebSocket ws = this.socket;
        if (ws == null || ws.isOutputClosed()) {
            return;
        }
        try {
            ws.sendText(GSON.toJson(obj), true);
        } catch (Exception e) {
            logger.accept("[mc-gemini-bridge] Failed to send frame: " + e.getMessage());
        }
    }

    private void connectNow() {
        if (!running.get()) {
            return;
        }
        URI uri;
        try {
            uri = URI.create(config.wsUrl);
        } catch (Exception e) {
            logger.accept("[mc-gemini-bridge] Invalid wsUrl '" + config.wsUrl + "': " + e.getMessage());
            scheduleReconnect();
            return;
        }
        if (!offlineLogged.get()) {
            logger.accept("[mc-gemini-bridge] Connecting to " + uri + " ...");
        }
        httpClient.newWebSocketBuilder()
                .header("Authorization", "Bearer " + config.token)
                .connectTimeout(Duration.ofSeconds(10))
                .buildAsync(uri, new ListenerImpl())
                .whenComplete((ws, err) -> {
                    if (!running.get()) {
                        if (ws != null) {
                            try {
                                ws.sendClose(WebSocket.NORMAL_CLOSURE, "Client stopped");
                            } catch (Exception ignored) {
                                // ignore close failure during shutdown
                            }
                        }
                        return;
                    }
                    if (err != null) {
                        consecutiveFailures++;
                        if (offlineLogged.compareAndSet(false, true)) {
                            logger.accept("[mc-gemini-bridge] Daemon unreachable (" + err.getMessage() + "); retrying silently in background.");
                        }
                        scheduleReconnect();
                        return;
                    }
                    this.socket = ws;
                    consecutiveFailures = 0;
                    offlineLogged.set(false);
                    logger.accept("[mc-gemini-bridge] Connected to mc-gemini-acp!");
                    onConnected.run();
                });
    }

    private void scheduleReconnect() {
        if (!running.get()) {
            return;
        }
        // A failed socket can fire both onError and onClose (or fail before open);
        // collapse those signals into a single pending reconnect attempt.
        if (!reconnectScheduled.compareAndSet(false, true)) {
            return;
        }
        int delaySec = consecutiveFailures <= 5 ? 2 : (consecutiveFailures <= 20 ? 5 : 10);
        scheduler.schedule(() -> {
            reconnectScheduled.set(false);
            connectNow();
        }, delaySec, TimeUnit.SECONDS);
    }

    private void handleDisconnect(WebSocket webSocket) {
        // Ignore callbacks from a superseded socket so they cannot null out a newer connection.
        if (this.socket == webSocket) {
            this.socket = null;
            if (this.onDisconnected != null) {
                try {
                    this.onDisconnected.run();
                } catch (Exception ignored) {
                }
            }
            scheduleReconnect();
        }
    }

    private final class ListenerImpl implements WebSocket.Listener {
        private final StringBuilder textBuffer = new StringBuilder();

        @Override
        public void onOpen(WebSocket webSocket) {
            webSocket.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            textBuffer.append(data);
            if (last) {
                String payload = textBuffer.toString();
                textBuffer.setLength(0);
                try {
                    JsonObject obj = JsonParser.parseString(payload).getAsJsonObject();
                    messageHandler.accept(obj);
                } catch (Exception e) {
                    logger.accept("[mc-gemini-bridge] Malformed JSON frame: " + e.getMessage());
                }
            }
            webSocket.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            logger.accept("[mc-gemini-bridge] Socket closed (" + statusCode + ": " + reason + ")");
            socket = null;
            scheduleReconnect();
            return null;
        }

        @Override
        public void onError(WebSocket webSocket, Throwable error) {
            logger.accept("[mc-gemini-bridge] Socket error: " + error.getMessage());
            socket = null;
            scheduleReconnect();
        }
    }
}
