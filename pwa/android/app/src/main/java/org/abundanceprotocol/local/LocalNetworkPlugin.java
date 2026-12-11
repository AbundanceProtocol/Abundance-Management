package org.abundanceprotocol.local;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Android 17 (API 37) blocks apps that target it from connecting to devices on the local network
 * (like the PC running the sync hub) unless they hold ACCESS_LOCAL_NETWORK, shown to the user as
 * "Nearby devices". Used by src/local/localNetwork.ts before syncing.
 */
@CapacitorPlugin(
    name = "LocalNetwork",
    permissions = { @Permission(alias = LocalNetworkPlugin.ALIAS, strings = { LocalNetworkPlugin.PERMISSION }) }
)
public class LocalNetworkPlugin extends Plugin {

    static final String ALIAS = "localNetwork";
    static final String PERMISSION = "android.permission.ACCESS_LOCAL_NETWORK";
    private static final int API_WITH_PERMISSION = 37;

    private String state() {
        if (Build.VERSION.SDK_INT < API_WITH_PERMISSION) return "granted";
        PermissionState s = getPermissionState(ALIAS);
        if (s == PermissionState.GRANTED) return "granted";
        if (s == PermissionState.DENIED) return "denied";
        return "prompt";
    }

    private void resolve(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("state", state());
        call.resolve(ret);
    }

    @PluginMethod
    public void status(PluginCall call) {
        resolve(call);
    }

    @PluginMethod
    public void request(PluginCall call) {
        if (state().equals("granted")) {
            resolve(call);
            return;
        }
        requestPermissionForAlias(ALIAS, call, "onResult");
    }

    @PermissionCallback
    private void onResult(PluginCall call) {
        resolve(call);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }
}
