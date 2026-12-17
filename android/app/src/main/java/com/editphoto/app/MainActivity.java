package com.editphoto.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.editphoto.app.tether.TetherPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(TetherPlugin.class); // has to be known before the page starts
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
