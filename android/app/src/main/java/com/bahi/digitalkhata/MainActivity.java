package com.bahi.digitalkhata;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Our own plugins must be registered before the bridge starts.
        registerPlugin(BahiPrinterPlugin.class);
        registerPlugin(BahiSpeechPlugin.class);
        registerPlugin(BahiAuthPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
