package net.attendly.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.Arrays;
import java.util.List;

/**
 * Listens for the room codes that professors' laptops broadcast (the format is in laptop-helper/README.md).
 * It only passes on what it heard; the website signs and sends it, and the server decides what it means.
 */
@CapacitorPlugin(
    name = "RoomListener",
    permissions = {
        @Permission(alias = RoomListenerPlugin.NEARBY, strings = { Manifest.permission.BLUETOOTH_SCAN }),
        // Before Android 12, listening for Bluetooth was part of the location permission.
        @Permission(alias = RoomListenerPlugin.LOCATION, strings = { Manifest.permission.ACCESS_FINE_LOCATION })
    }
)
public class RoomListenerPlugin extends Plugin {

    static final String NEARBY = "nearby";
    static final String LOCATION = "location";

    private static final int COMPANY_ID = 0xFFFF;
    private static final byte[] PREFIX = { 'A', 'T' };
    private static final int CODE_BYTES = 12;
    private static final int MAX_MS = 20_000;
    /** The server refuses reports with more than 400. */
    private static final int MAX_READINGS = 300;

    private final Handler main = new Handler(Looper.getMainLooper());

    /** listen({ ms }) → { readings: [{ code, rssi }] }; rejects without permission or with Bluetooth off. */
    @PluginMethod
    public void listen(PluginCall call) {
        if (getPermissionState(permissionAlias()) == PermissionState.GRANTED) start(call);
        else requestPermissionForAlias(permissionAlias(), call, "onPermission");
    }

    @PermissionCallback
    private void onPermission(PluginCall call) {
        if (getPermissionState(permissionAlias()) == PermissionState.GRANTED) start(call);
        else call.reject("Bluetooth is not allowed", "DENIED");
    }

    private static String permissionAlias() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? NEARBY : LOCATION;
    }

    @SuppressLint("MissingPermission") // checked in listen()
    private void start(PluginCall call) {
        BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
        BluetoothLeScanner scanner = adapter == null || !adapter.isEnabled() ? null : adapter.getBluetoothLeScanner();
        if (scanner == null) {
            call.reject("Bluetooth is off", "OFF");
            return;
        }
        int ms = Math.min(Math.max(call.getInt("ms", 6_000), 1_000), MAX_MS);
        JSArray readings = new JSArray(); // only used on the main thread, like the callbacks below
        ScanCallback callback = new ScanCallback() {
            @Override
            public void onScanResult(int type, ScanResult result) {
                String code = codeOf(result.getScanRecord());
                if (code == null || readings.length() >= MAX_READINGS) return;
                JSObject reading = new JSObject();
                reading.put("code", code);
                reading.put("rssi", result.getRssi());
                readings.put(reading);
            }

            @Override
            public void onScanFailed(int error) {
                main.removeCallbacksAndMessages(call);
                call.reject("Listening failed: " + error, "FAILED");
            }
        };
        // By content, not by device: Windows changes the laptop's Bluetooth address with every code.
        List<ScanFilter> filters = List.of(new ScanFilter.Builder().setManufacturerData(COMPANY_ID, PREFIX, new byte[] { -1, -1 }).build());
        ScanSettings settings = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
        scanner.startScan(filters, settings, callback);
        main.postAtTime(
            () -> {
                if (adapter.isEnabled()) scanner.stopScan(callback);
                JSObject heard = new JSObject();
                heard.put("readings", readings);
                call.resolve(heard);
            },
            call,
            android.os.SystemClock.uptimeMillis() + ms
        );
    }

    /** The room code as the server writes it (base64url), or null when it is something else. */
    private static String codeOf(ScanRecord record) {
        byte[] data = record == null ? null : record.getManufacturerSpecificData(COMPANY_ID);
        if (data == null || data.length != PREFIX.length + CODE_BYTES || data[0] != PREFIX[0] || data[1] != PREFIX[1]) return null;
        byte[] code = Arrays.copyOfRange(data, PREFIX.length, data.length);
        return Base64.encodeToString(code, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }
}
