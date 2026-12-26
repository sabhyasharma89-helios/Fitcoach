package app.fitos.personal;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // The phone's back button closes the camera or sheet, then goes to the page before.
        // Only on the first page does it leave the app, and then the app stays open behind.
        getOnBackPressedDispatcher().addCallback(
            this,
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    WebView web = getBridge() == null ? null : getBridge().getWebView();
                    if (web != null && web.canGoBack()) web.goBack();
                    else moveTaskToBack(true);
                }
            }
        );
    }
}
