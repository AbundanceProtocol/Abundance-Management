package org.abundanceprotocol.local;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Receives text/links shared to the app from Android's share sheet (ACTION_SEND, text/plain)
 * and hands them to the web app (src/local/shareIntake.ts).
 */
@CapacitorPlugin(name = "ShareReceiver")
public class ShareReceiverPlugin extends Plugin {

    private static JSObject pending;

    /** Called from MainActivity for the launch intent; kept until the web app asks for it. */
    static void stash(Intent intent) {
        JSObject data = read(intent);
        if (data != null) pending = data;
    }

    private static JSObject read(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return null;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String title = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (text == null && title == null) return null;
        JSObject data = new JSObject();
        data.put("text", text == null ? "" : text);
        data.put("title", title == null ? "" : title);
        return data;
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        JSObject data = read(intent);
        if (data == null) return;
        if (hasListeners("shared")) {
            pending = null;
            notifyListeners("shared", data);
        } else {
            pending = data;
        }
    }

    @PluginMethod
    public void getPending(PluginCall call) {
        JSObject data = pending != null ? pending : new JSObject();
        pending = null;
        call.resolve(data);
    }

    @PluginMethod
    public void goBack(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            getActivity().moveTaskToBack(true);
            call.resolve();
        });
    }
}
