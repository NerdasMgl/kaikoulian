package com.brason.kaikoulian;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;
import javax.net.ssl.HttpsURLConnection;

public final class PracticeActivity extends Activity {
    private static final String ORIGIN = "https://106.15.138.54";
    private static final String APP = "/kaikoulian-ios";
    private static final String SHELL = APP + "/app-shell/";
    private static final int MIC = 21, EXPORT = 22;
    private WebView web;
    private SharedPreferences store;
    private PermissionRequest microphone;
    private PracticeMicrophone nativeMic;
    private byte[] exportData;
    private volatile String runtime = "";

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        store = getSharedPreferences("practice-device", MODE_PRIVATE);
        web = new WebView(this);
        nativeMic = new PracticeMicrophone(this,web);
        setContentView(web);
        getWindow().setStatusBarColor(Color.rgb(33,56,46));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.addJavascriptInterface(new ExportActions(), "PracticeDevice");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return !localPage(req.getUrl());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri url = req.getUrl();
                if (!localPage(url)) return null;
                String name = url.getPath().substring(SHELL.length());
                if (name.isEmpty()) name = "index.html";
                if (!req.getMethod().equals("GET") || !name.matches("[a-zA-Z0-9_./-]+") || name.contains("..")) return missing();
                if (name.startsWith("native-audio/")) {
                    WebResourceResponse clip=nativeMic.recording(name.substring("native-audio/".length()));
                    return clip == null ? missing() : clip;
                }
                String mime=URLConnectionType.forFile(name);
                try {
                    InputStream bytes=name.equals("mobile-runtime.js")
                        ? new ByteArrayInputStream(runtime.getBytes(StandardCharsets.UTF_8)) : getAssets().open("slipcase/"+name);
                    return new WebResourceResponse(mime,mime.startsWith("text/") || mime.contains("javascript") ? "UTF-8" : null,bytes);
                } catch (IOException ex) { return missing(); }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest req) {
                if (!ORIGIN.equals(req.getOrigin().toString().replaceAll("/$","")) ||
                    !Arrays.asList(req.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) { req.deny(); return; }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    req.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                } else {
                    if (microphone != null) microphone.deny();
                    microphone=req;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},MIC);
                }
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest req) {
                if (microphone==req) microphone=null;
            }
        });
        new Thread(this::startLibrary, "PracticeLibrary").start();
    }

    private static boolean localPage(Uri url) {
        return "https".equals(url.getScheme()) && "106.15.138.54".equals(url.getHost()) &&
            (url.getPort()==-1 || url.getPort()==443) && url.getUserInfo()==null &&
            url.getPath()!=null && url.getPath().startsWith(SHELL);
    }
    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain", "UTF-8",404,"Not found",null,new ByteArrayInputStream(new byte[0]));
    }
    private static String read(InputStream input, int max) throws IOException {
        try (InputStream in=input; ByteArrayOutputStream data=new ByteArrayOutputStream()) {
            byte[] buf=new byte[8192]; int n;
            while ((n=in.read(buf))!=-1) {
                if (data.size()+n>max) throw new IOException("响应过大");
                data.write(buf,0,n);
            }
            return new String(data.toByteArray(),StandardCharsets.UTF_8);
        }
    }
    private JSONObject service(String endpoint,String grant) throws Exception {
        HttpsURLConnection c=(HttpsURLConnection)new URL(ORIGIN+APP+"/api/app/"+endpoint).openConnection();
        c.setInstanceFollowRedirects(false); c.setConnectTimeout(3500); c.setReadTimeout(5000);
        try {
            if (grant!=null) {
                c.setRequestMethod("POST"); c.setRequestProperty("X-Test-Build",grant);
                c.setDoOutput(true); c.setFixedLengthStreamingMode(0); c.getOutputStream().close();
            }
            if (c.getResponseCode()!=200) throw new IOException("服务未连接");
            return new JSONObject(read(c.getInputStream(),8*1024*1024));
        } finally { c.disconnect(); }
    }
    private void startLibrary() {
        String token=store.getString("token","");
        String list=store.getString("workbench-v1","");
        try {
            if (token.isEmpty()) {
                String grant=new JSONObject(read(getAssets().open("test-build.json"),4096)).getString("enrollment");
                String issued=service("enroll",grant).getString("token");
                if (issued.matches("kk1_[a-f0-9]{64}")) { token=issued; store.edit().putString("token",token).apply(); }
            }
        } catch (Exception offline) { /* Questions are also bundled for an offline first launch. */ }
        try {
            JSONObject data=service("catalog",null);
            if (data.getString("edition").equals("workbench-v1")) {
                list=data.getJSONArray("questions").toString(); store.edit().putString("workbench-v1",list).apply();
            }
        } catch (Exception offline) { /* Keep the last complete catalogue. */ }
        try {
            JSONObject state=new JSONObject().put("baseURL",ORIGIN+APP).put("token",token);
            if (!list.isEmpty()) state.put("questions",new JSONArray(list));
            if (!token.isEmpty()) {
                byte[] hash=MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
                StringBuilder id=new StringBuilder();
                for (byte b: hash) id.append(String.format(Locale.ROOT,"%02x",b&255));
                state.put("scope",id.toString());
            }
            runtime="("+read(getAssets().open("android-runtime.js"),32000)+")("+state.toString()+");";
        } catch (Exception invalid) { runtime=""; }
        runOnUiThread(()->{if(!isDestroyed() && !isFinishing()) web.loadUrl(ORIGIN+SHELL+"index.html");});
    }
    @Override public void onRequestPermissionsResult(int code,String[] names,int[] results) {
        super.onRequestPermissionsResult(code,names,results);
        if (code==PracticeMicrophone.PERMISSION) {
            nativeMic.permissionResult(results.length>0 && results[0]==PackageManager.PERMISSION_GRANTED);
            return;
        }
        if(code==MIC && microphone!=null) {
            if(results.length>0 && results[0]==PackageManager.PERMISSION_GRANTED)
                microphone.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            else microphone.deny();
            microphone=null;
        }
    }
    public final class ExportActions {
        @JavascriptInterface public void setExamAwake(boolean active) {
            runOnUiThread(()->{
                String current=web.getUrl();
                if (!isDestroyed() && current!=null && localPage(Uri.parse(current))) web.setKeepScreenOn(active);
            });
        }
        @JavascriptInterface public void microphone(String action,String call,String take) {
            runOnUiThread(()->{
                String current=web.getUrl();
                if (!isDestroyed() && current!=null && localPage(Uri.parse(current))) nativeMic.command(action,call,take);
            });
        }
        @JavascriptInterface public void saveFile(String name,String encoded) {
            if(encoded==null || encoded.length()>44800000 || name==null || name.length()>128) return;
            try {
                final byte[] data=android.util.Base64.decode(encoded,android.util.Base64.DEFAULT);
                runOnUiThread(()->{
                    if(exportData!=null) return;
                    exportData=data;
                    Intent pick=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                    pick.setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,name.replaceAll("[^\\p{L}\\p{N}._ -]","_"));
                    startActivityForResult(pick,EXPORT);
                });
            } catch(IllegalArgumentException invalid) { /* Malformed export. */ }
        }
        @JavascriptInterface public void showSettings() {
            runOnUiThread(()->startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:"+getPackageName()))));
        }
    }
    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if(request!=EXPORT) return;
        byte[] bytes=exportData; exportData=null;
        if(result!=RESULT_OK || bytes==null || data==null || data.getData()==null) return;
        try(OutputStream output=getContentResolver().openOutputStream(data.getData())) { if(output!=null) output.write(bytes); }
        catch(IOException error) { Toast.makeText(this,"文件保存失败，请再试一次",Toast.LENGTH_SHORT).show(); }
    }
    @Override public void onBackPressed() {
        if(web.canGoBack()) web.goBack(); else super.onBackPressed();
    }
    @Override protected void onStop() {
        if (nativeMic!=null) nativeMic.interrupt();
        super.onStop();
    }
    @Override protected void onDestroy() {
        if (nativeMic!=null) nativeMic.close();
        super.onDestroy();
    }
    private static class URLConnectionType {
        static String forFile(String name) {
            if(name.endsWith(".html")) return "text/html";
            if(name.endsWith(".css")) return "text/css";
            if(name.endsWith(".js")) return "application/javascript";
            if(name.endsWith(".webp")) return "image/webp";
            if(name.endsWith(".woff2")) return "font/woff2";
            return "application/octet-stream";
        }
    }
}
