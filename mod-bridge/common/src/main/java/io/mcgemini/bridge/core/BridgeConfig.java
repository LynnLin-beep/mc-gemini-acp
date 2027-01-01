package io.mcgemini.bridge.core;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * Shared JSON configuration loader (pure Java 17, works across Fabric/Forge/NeoForge
 * and all Minecraft versions 1.18.2 ~ 1.21.4+).
 */
public final class BridgeConfig {
    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();
    private static final String EMBEDDED_DEFAULTS_RESOURCE = "/mc-gemini-bridge-defaults.json";

    public String wsUrl = "ws://127.0.0.1:38476/ws";
    public String token = "CHANGE_ME_TO_MOD_BRIDGE_TOKEN";
    public String botUsername = "GeminiPlayer";
    public int syncIntervalTicks = 20;
    public String adaptMode = "standard";
    public boolean enableRuntimeProbe = false;

    private static BridgeConfig loadEmbeddedDefaults() {
        try (InputStream in = BridgeConfig.class.getResourceAsStream(EMBEDDED_DEFAULTS_RESOURCE)) {
            if (in != null) {
                String raw = new String(in.readAllBytes(), StandardCharsets.UTF_8);
                BridgeConfig parsed = GSON.fromJson(raw, BridgeConfig.class);
                if (parsed != null) {
                    return parsed;
                }
            }
        } catch (IOException ignored) {
            // Fall back to hardcoded defaults.
        }
        return new BridgeConfig();
    }

    public static BridgeConfig loadOrCreate(Path configDir) {
        Path file = configDir.resolve("mc-gemini-bridge.json");
        if (Files.exists(file)) {
            try {
                String raw = Files.readString(file);
                BridgeConfig parsed = GSON.fromJson(raw, BridgeConfig.class);
                if (parsed != null) {
                    return parsed;
                }
            } catch (IOException ignored) {
                // Fall back to embedded/default config.
            }
        }

        BridgeConfig defaults = loadEmbeddedDefaults();
        try {
            Files.createDirectories(configDir);
            Files.writeString(file, GSON.toJson(defaults));
        } catch (IOException ignored) {
            // Ignore write failure on read-only FS.
        }
        return defaults;
    }
}
