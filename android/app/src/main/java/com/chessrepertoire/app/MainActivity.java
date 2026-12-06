package com.chessrepertoire.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Must happen before the bridge reads the launch intent.
        setIntent(sharedToView(getIntent()));
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(sharedToView(intent));
    }

    /**
     * "Share to Chess Repertoire" arrives as ACTION_SEND, which the web side
     * does not see. Turn it into ACTION_VIEW, like "Open with": a shared file
     * keeps its content:// address; shared text (a PGN or a link) is carried
     * in a chessrepertoire://import?text=... address.
     */
    @SuppressWarnings("deprecation") // the typed getParcelableExtra needs Android 13
    private static Intent sharedToView(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return intent;
        Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        Uri data = null;
        if (stream != null) {
            data = stream;
        } else {
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (text != null && text.length() > 0) {
                data = new Uri.Builder().scheme("chessrepertoire").authority("import").appendQueryParameter("text", text.toString()).build();
            }
        }
        if (data == null) return intent;
        Intent view = new Intent(Intent.ACTION_VIEW, data);
        view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return view;
    }
}
