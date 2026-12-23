package net.attendly.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;

/** Shows the Attendly website (capacitor.config.json) and gives it the Bluetooth listener and passkeys. */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(RoomListenerPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        allowPasskeys();
    }

    /**
     * Lets the website ask for face, fingerprint or PIN. Android allows it only for a site that names this app
     * in its .well-known/assetlinks.json. On an old web view the website says that it is not supported.
     */
    private void allowPasskeys() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) return;
        WebSettingsCompat.setWebAuthenticationSupport(
            getBridge().getWebView().getSettings(),
            WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP
        );
    }
}
