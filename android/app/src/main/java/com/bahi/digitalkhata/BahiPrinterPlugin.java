package com.bahi.digitalkhata;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothClass;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.os.Build;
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

import java.io.IOException;
import java.io.OutputStream;
import java.util.UUID;

/**
 * Prints raw ESC/POS bytes on a paired classic-Bluetooth (SPP) printer, the
 * kind most shops use. The socket is kept open between bills, and opened
 * again once if the printer was switched off in between.
 */
@CapacitorPlugin(
    name = "BahiPrinter",
    permissions = {
        @Permission(alias = "bt", strings = { Manifest.permission.BLUETOOTH_CONNECT })
    }
)
public class BahiPrinterPlugin extends Plugin {
    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    private BluetoothSocket socket;
    private String socketAddress;

    private BluetoothAdapter adapter() {
        BluetoothManager m = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return m == null ? null : m.getAdapter();
    }

    /** Android 12+ asks for "Nearby devices" before Bluetooth can be used. */
    private boolean needsPermission() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && getPermissionState("bt") != PermissionState.GRANTED;
    }

    @PluginMethod
    public void listPaired(PluginCall call) {
        if (needsPermission()) {
            requestPermissionForAlias("bt", call, "listPairedPerm");
            return;
        }
        doList(call);
    }

    @PermissionCallback
    private void listPairedPerm(PluginCall call) {
        if (needsPermission()) call.reject("Permission denied", "denied");
        else doList(call);
    }

    @SuppressLint("MissingPermission")
    private void doList(PluginCall call) {
        BluetoothAdapter a = adapter();
        JSObject ret = new JSObject();
        JSArray list = new JSArray();
        if (a == null) {
            call.reject("Bluetooth not supported", "unsupported");
            return;
        }
        ret.put("enabled", a.isEnabled());
        if (a.isEnabled()) {
            for (BluetoothDevice d : a.getBondedDevices()) {
                JSObject o = new JSObject();
                o.put("name", d.getName() == null ? d.getAddress() : d.getName());
                o.put("address", d.getAddress());
                int t = d.getType();
                o.put("type", t == BluetoothDevice.DEVICE_TYPE_CLASSIC ? "classic" : t == BluetoothDevice.DEVICE_TYPE_LE ? "le" : t == BluetoothDevice.DEVICE_TYPE_DUAL ? "dual" : "unknown");
                BluetoothClass c = d.getBluetoothClass();
                boolean printer = c != null && (c.getMajorDeviceClass() == BluetoothClass.Device.Major.IMAGING);
                o.put("printer", printer);
                list.put(o);
            }
        }
        ret.put("devices", list);
        call.resolve(ret);
    }

    @PluginMethod
    public void print(PluginCall call) {
        if (needsPermission()) {
            requestPermissionForAlias("bt", call, "printPerm");
            return;
        }
        doPrint(call);
    }

    @PermissionCallback
    private void printPerm(PluginCall call) {
        if (needsPermission()) call.reject("Permission denied", "denied");
        else doPrint(call);
    }

    private void doPrint(final PluginCall call) {
        final String address = call.getString("address");
        final String data = call.getString("data");
        if (address == null || data == null) {
            call.reject("address and data are needed");
            return;
        }
        final byte[] bytes;
        try {
            bytes = Base64.decode(data, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("Bad data");
            return;
        }
        new Thread(() -> {
            int[] written = {0};
            try {
                write(address, bytes, written);
                call.resolve();
            } catch (IOException first) {
                closeSocket();
                // Part of the job already reached the printer: sending it all again would print
                // garbage (the printer may still be inside a picture block) or a receipt twice.
                if (written[0] > 0) {
                    call.reject("The printer stopped part way", "partial");
                    return;
                }
                // Nothing went through: the printer may have been switched off and on. Open a fresh socket once.
                try {
                    write(address, bytes, written);
                    call.resolve();
                } catch (IOException e) {
                    closeSocket();
                    call.reject("Could not reach the printer: " + e.getMessage(), written[0] > 0 ? "partial" : "failed");
                } catch (SecurityException e) {
                    call.reject("Permission denied", "denied");
                }
            } catch (SecurityException e) {
                call.reject("Permission denied", "denied");
            } catch (IllegalStateException e) {
                call.reject(e.getMessage(), "off");
            }
        }).start();
    }

    @SuppressLint("MissingPermission")
    private synchronized void write(String address, byte[] bytes, int[] written) throws IOException {
        BluetoothAdapter a = adapter();
        if (a == null || !a.isEnabled()) throw new IllegalStateException("Bluetooth is off");
        if (socket == null || !socket.isConnected() || !address.equals(socketAddress)) {
            closeSocket();
            BluetoothDevice d = a.getRemoteDevice(address);
            a.cancelDiscovery();
            BluetoothSocket s;
            try {
                s = d.createRfcommSocketToServiceRecord(SPP);
                s.connect();
            } catch (IOException secure) {
                // Some cheap printers only accept an insecure link.
                s = d.createInsecureRfcommSocketToServiceRecord(SPP);
                s.connect();
            }
            socket = s;
            socketAddress = address;
        }
        OutputStream out = socket.getOutputStream();
        int step = 1024;
        for (int i = 0; i < bytes.length; i += step) {
            out.write(bytes, i, Math.min(step, bytes.length - i));
            out.flush();
            written[0] = i + Math.min(step, bytes.length - i);
            try {
                Thread.sleep(8);
            } catch (InterruptedException ignored) {
            }
        }
    }

    private synchronized void closeSocket() {
        if (socket != null) {
            try {
                socket.close();
            } catch (IOException ignored) {
            }
        }
        socket = null;
        socketAddress = null;
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        closeSocket();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        closeSocket();
    }
}
