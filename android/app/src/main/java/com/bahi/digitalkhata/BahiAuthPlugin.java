package com.bahi.digitalkhata;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;

import androidx.activity.result.ActivityResult;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/**
 * Sign-in and unlock without anything to remember.
 *
 * googleSignIn: Android's own Google account picker (Credential Manager). It
 * returns a Google ID token that the web layer hands to Firebase
 * (signInWithCredential), so the Firebase session stays in one place.
 * Free; needs the app's SHA-1 added to the Firebase project.
 *
 * unlock: the phone's own fingerprint / face / pattern / PIN — whatever the
 * shopkeeper already uses to open the phone. Android 11+: BiometricPrompt
 * with the screen lock allowed; Android 10: the same via the older switch;
 * Android 7–9: the phone's lock screen (KeyguardManager).
 */
@CapacitorPlugin(name = "BahiAuth")
public class BahiAuthPlugin extends Plugin {

    private final Executor background = Executors.newSingleThreadExecutor();

    // ── Google ──────────────────────────────────────────────────────────────

    @PluginMethod
    public void googleSignIn(final PluginCall call) {
        final String clientId = call.getString("clientId");
        if (clientId == null || clientId.isEmpty()) {
            call.reject("Google sign-in is not set up", "not_configured");
            return;
        }
        // silent: only an account already used with Bahi, picked without asking
        // (one-tap return). Otherwise the full "Sign in with Google" chooser.
        final boolean silent = Boolean.TRUE.equals(call.getBoolean("silent", false));
        final String nonce = call.getString("nonce");
        final CredentialManager cm = CredentialManager.create(getContext());
        GetCredentialRequest request;
        if (silent) {
            GetGoogleIdOption.Builder b = new GetGoogleIdOption.Builder()
                    .setServerClientId(clientId)
                    .setFilterByAuthorizedAccounts(true)
                    .setAutoSelectEnabled(true);
            if (nonce != null) b.setNonce(nonce);
            request = new GetCredentialRequest.Builder().addCredentialOption(b.build()).build();
        } else {
            GetSignInWithGoogleOption.Builder b = new GetSignInWithGoogleOption.Builder(clientId);
            if (nonce != null) b.setNonce(nonce);
            request = new GetCredentialRequest.Builder().addCredentialOption(b.build()).build();
        }
        final Activity activity = getActivity();
        cm.getCredentialAsync(
                activity,
                request,
                new CancellationSignal(),
                background,
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse result) {
                        Credential c = result.getCredential();
                        if (c instanceof CustomCredential
                                && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(c.getType())) {
                            try {
                                GoogleIdTokenCredential g = GoogleIdTokenCredential.createFrom(c.getData());
                                JSObject ret = new JSObject();
                                ret.put("idToken", g.getIdToken());
                                ret.put("email", g.getId());
                                ret.put("name", g.getDisplayName());
                                call.resolve(ret);
                            } catch (Exception e) {
                                call.reject("Unexpected Google answer", "failed");
                            }
                        } else {
                            call.reject("Unexpected credential", "failed");
                        }
                    }

                    @Override
                    public void onError(GetCredentialException e) {
                        if (e instanceof GetCredentialCancellationException) call.reject("Cancelled", "cancelled");
                        else if (e instanceof NoCredentialException) call.reject("No Google account", "no_account");
                        else call.reject(String.valueOf(e.getMessage()), "failed");
                    }
                });
    }

    @PluginMethod
    public void googleSignOut(final PluginCall call) {
        CredentialManager cm = CredentialManager.create(getContext());
        cm.clearCredentialStateAsync(
                new ClearCredentialStateRequest(),
                new CancellationSignal(),
                background,
                new CredentialManagerCallback<Void, ClearCredentialException>() {
                    @Override
                    public void onResult(Void unused) {
                        call.resolve();
                    }

                    @Override
                    public void onError(ClearCredentialException e) {
                        call.resolve(); // nothing to clear is fine
                    }
                });
    }

    // ── Phone's own lock ────────────────────────────────────────────────────

    private boolean deviceSecure() {
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        return km != null && km.isDeviceSecure();
    }

    @PluginMethod
    public void unlockAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        boolean secure = deviceSecure();
        boolean bio = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            BiometricManager bm = getContext().getSystemService(BiometricManager.class);
            bio = bm != null && bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK) == BiometricManager.BIOMETRIC_SUCCESS;
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            BiometricManager bm = getContext().getSystemService(BiometricManager.class);
            bio = bm != null && bm.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS;
        }
        ret.put("available", secure);
        ret.put("biometric", bio);
        call.resolve(ret);
    }

    @PluginMethod
    public void unlock(final PluginCall call) {
        if (!deviceSecure()) {
            call.reject("The phone has no screen lock", "unavailable");
            return;
        }
        final String title = call.getString("title", "Bahi");
        final String subtitle = call.getString("subtitle", "");
        getActivity().runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    BiometricPrompt p = new BiometricPrompt.Builder(getContext())
                            .setTitle(title)
                            .setSubtitle(subtitle)
                            .setAllowedAuthenticators(
                                    BiometricManager.Authenticators.BIOMETRIC_WEAK
                                            | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                            .build();
                    p.authenticate(new CancellationSignal(), getContext().getMainExecutor(), promptCallback(call));
                } else if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q) {
                    @SuppressWarnings("deprecation")
                    BiometricPrompt p = new BiometricPrompt.Builder(getContext())
                            .setTitle(title)
                            .setSubtitle(subtitle)
                            .setDeviceCredentialAllowed(true)
                            .build();
                    p.authenticate(new CancellationSignal(), getContext().getMainExecutor(), promptCallback(call));
                } else {
                    keyguard(call, title, subtitle);
                }
            } catch (Exception e) {
                keyguard(call, title, subtitle);
            }
        });
    }

    private BiometricPrompt.AuthenticationCallback promptCallback(final PluginCall call) {
        return new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            }

            @Override
            public void onAuthenticationError(int errorCode, CharSequence errString) {
                boolean cancelled = errorCode == BiometricPrompt.BIOMETRIC_ERROR_CANCELED
                        || errorCode == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED;
                call.reject(String.valueOf(errString), cancelled ? "cancelled" : "failed");
            }
            // onAuthenticationFailed: one finger not recognised — the prompt stays open.
        };
    }

    @SuppressWarnings("deprecation")
    private void keyguard(PluginCall call, String title, String subtitle) {
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        Intent i = km == null ? null : km.createConfirmDeviceCredentialIntent(title, subtitle);
        if (i == null) {
            call.reject("The phone has no screen lock", "unavailable");
            return;
        }
        startActivityForResult(call, i, "keyguardResult");
    }

    @ActivityCallback
    private void keyguardResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_OK) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } else {
            call.reject("Cancelled", "cancelled");
        }
    }
}
