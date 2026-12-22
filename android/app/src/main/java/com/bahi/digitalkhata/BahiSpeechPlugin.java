package com.bahi.digitalkhata;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONException;

import java.util.ArrayList;

/**
 * Listens once, the way voice entry needs it:
 *  - up to five guesses with their confidence, so the app can choose the
 *    one that makes sense (a known customer, an amount, a direction);
 *  - the shop's own customer names and khata words given to the recogniser
 *    as hints (Android 13+), so "Bilal" is not heard as "Bill";
 *  - a longer pause allowed before it stops, so a shopkeeper who stops to
 *    think between the name and the amount is not cut off.
 */
@CapacitorPlugin(
    name = "BahiSpeech",
    permissions = {
        @Permission(alias = "mic", strings = { Manifest.permission.RECORD_AUDIO })
    }
)
public class BahiSpeechPlugin extends Plugin {
    private SpeechRecognizer recognizer;
    private PluginCall current;
    private final Handler main = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void available(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", SpeechRecognizer.isRecognitionAvailable(getContext()));
        ret.put("biasing", Build.VERSION.SDK_INT >= 33);
        call.resolve(ret);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("mic") != PermissionState.GRANTED) {
            requestPermissionForAlias("mic", call, "startPerm");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void startPerm(PluginCall call) {
        if (getPermissionState("mic") != PermissionState.GRANTED) {
            call.reject("denied", "denied");
            return;
        }
        begin(call);
    }

    private void begin(PluginCall call) {
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("unavailable", "unavailable");
            return;
        }
        final String lang = call.getString("language", "ur-PK");
        final int max = Math.max(1, Math.min(10, call.getInt("maxResults", 5)));
        final ArrayList<String> hints = new ArrayList<>();
        JSArray list = call.getArray("hints", new JSArray());
        for (int i = 0; i < list.length() && hints.size() < 300; i++) {
            try {
                String s = list.getString(i);
                if (s != null && !s.trim().isEmpty()) hints.add(s.trim());
            } catch (JSONException ignored) {
                // skip a bad entry
            }
        }
        call.setKeepAlive(true);
        main.post(() -> {
            stopQuietly();
            current = call;
            recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
            recognizer.setRecognitionListener(new Listener());
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, max);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
            // Let the speaker pause (recognisers may treat these as hints only).
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2000L);
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L);
            if (Build.VERSION.SDK_INT >= 33 && !hints.isEmpty()) {
                intent.putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, hints);
            }
            try {
                recognizer.startListening(intent);
            } catch (Exception e) {
                finishError("other");
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        main.post(() -> {
            if (recognizer != null) recognizer.stopListening();
            call.resolve();
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        main.post(() -> {
            if (current != null) finishError("aborted");
            stopQuietly();
            call.resolve();
        });
    }

    private void stopQuietly() {
        if (recognizer != null) {
            try {
                recognizer.destroy();
            } catch (Exception ignored) {
                // already gone
            }
            recognizer = null;
        }
    }

    private void finishError(String code) {
        PluginCall c = current;
        current = null;
        if (c != null) {
            c.setKeepAlive(false);
            c.reject(code, code);
        }
        main.post(this::stopQuietly);
    }

    private JSObject pack(Bundle b) {
        JSObject ret = new JSObject();
        JSArray matches = new JSArray();
        JSArray scores = new JSArray();
        ArrayList<String> m = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        float[] s = b == null ? null : b.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES);
        if (m != null) {
            for (int i = 0; i < m.size(); i++) {
                matches.put(m.get(i));
                try {
                    scores.put(s != null && i < s.length ? (double) s[i] : -1.0);
                } catch (JSONException ignored) {
                    // keep going
                }
            }
        }
        ret.put("matches", matches);
        ret.put("scores", scores);
        return ret;
    }

    private class Listener implements RecognitionListener {
        @Override public void onReadyForSpeech(Bundle params) { notifyListeners("state", new JSObject().put("status", "listening")); }
        @Override public void onBeginningOfSpeech() {}
        @Override public void onRmsChanged(float rmsdB) {}
        @Override public void onBufferReceived(byte[] buffer) {}
        @Override public void onEndOfSpeech() { notifyListeners("state", new JSObject().put("status", "thinking")); }
        @Override public void onEvent(int eventType, Bundle params) {}

        @Override
        public void onPartialResults(Bundle partial) {
            notifyListeners("partial", pack(partial));
        }

        @Override
        public void onResults(Bundle results) {
            PluginCall c = current;
            current = null;
            if (c != null) {
                c.setKeepAlive(false);
                c.resolve(pack(results));
            }
            main.post(BahiSpeechPlugin.this::stopQuietly);
        }

        @Override
        public void onError(int error) {
            String code;
            switch (error) {
                case SpeechRecognizer.ERROR_NO_MATCH:
                case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                    code = "no_speech";
                    break;
                case SpeechRecognizer.ERROR_NETWORK:
                case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                case SpeechRecognizer.ERROR_SERVER:
                    code = "network";
                    break;
                case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                    code = "denied";
                    break;
                case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED:
                case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE:
                    code = "language";
                    break;
                default:
                    code = "other";
            }
            finishError(code);
        }
    }

    @Override
    protected void handleOnDestroy() {
        main.post(this::stopQuietly);
    }
}
