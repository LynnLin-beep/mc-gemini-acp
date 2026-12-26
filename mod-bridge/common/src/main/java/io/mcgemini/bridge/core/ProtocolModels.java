package io.mcgemini.bridge.core;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

/**
 * Pure Java 17 builders for mc-gemini-mod-bridge v1 frames.
 */
public final class ProtocolModels {
    public static final int PROTOCOL_VERSION = 1;

    private ProtocolModels() {}

    public static JsonObject hello(
            String modLoader,
            String mcVersion,
            String username,
            JsonArray loadedMods,
            String[] customActions
    ) {
        JsonObject obj = new JsonObject();
        obj.addProperty("type", "hello");
        obj.addProperty("protocolVersion", PROTOCOL_VERSION);
        obj.addProperty("modLoader", modLoader);
        obj.addProperty("mcVersion", mcVersion);
        obj.addProperty("username", username);
        obj.add("mods", loadedMods != null ? loadedMods : new JsonArray());

        JsonArray actions = new JsonArray();
        if (customActions != null) {
            for (String a : customActions) {
                actions.add(a);
            }
        }
        obj.add("customActions", actions);
        return obj;
    }

    public static JsonObject stateUpdate(String requestId, JsonObject state) {
        JsonObject obj = new JsonObject();
        obj.addProperty("type", "state_update");
        if (requestId != null) {
            obj.addProperty("requestId", requestId);
        }
        obj.add("state", state != null ? state : new JsonObject());
        return obj;
    }

    public static JsonObject chatEvent(String sender, String message, boolean whisper) {
        JsonObject ev = new JsonObject();
        ev.addProperty("type", "event");
        ev.addProperty("eventType", whisper ? "whisper" : "chat");
        ev.addProperty("priority", "high");
        ev.addProperty("summary", (whisper ? "[私聊] " : "[公屏聊天] ") + sender + ": " + message);

        JsonObject payload = new JsonObject();
        payload.addProperty("sender", sender);
        payload.addProperty("message", message);
        payload.addProperty("whisper", whisper);
        ev.add("payload", payload);
        return ev;
    }

    public static JsonObject actionResult(String requestId, boolean ok, String message, JsonObject data, String errorCode) {
        JsonObject obj = new JsonObject();
        obj.addProperty("type", "action_result");
        obj.addProperty("requestId", requestId);
        obj.addProperty("ok", ok);
        obj.addProperty("message", message);
        if (data != null) {
            obj.add("data", data);
        }
        if (errorCode != null) {
            obj.addProperty("errorCode", errorCode);
        }
        return obj;
    }

    public static String dayPhase(long timeOfDay) {
        long t = ((timeOfDay % 24000L) + 24000L) % 24000L;
        if (t < 1500) return "morning";
        if (t < 12000) return "day";
        if (t < 13500) return "sunset";
        return "night";
    }
}
