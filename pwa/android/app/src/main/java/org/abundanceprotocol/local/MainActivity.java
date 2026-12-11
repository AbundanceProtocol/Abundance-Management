package org.abundanceprotocol.local;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShareReceiverPlugin.class);
        registerPlugin(LocalNetworkPlugin.class);
        // A share that cold-starts the app arrives as the launch intent.
        if (savedInstanceState == null) ShareReceiverPlugin.stash(getIntent());
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
