package com.brason.kaikoulian;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.media.MediaRecorder;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import org.json.JSONObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** Records AAC directly on Android. Only completed takes can be read by the practice page. */
final class PracticeMicrophone {
    static final int PERMISSION = 23;
    private final Activity activity;
    private final WebView page;
    private final File clips;
    private final Map<String,File> finished = new ConcurrentHashMap<>();
    private MediaRecorder recorder;
    private String active, permissionReply;
    private File output;

    PracticeMicrophone(Activity activity, WebView page) {
        this.activity=activity;
        this.page=page;
        clips=new File(activity.getCacheDir(),"practice-recordings");
        clips.mkdirs();
        File[] leftovers=clips.listFiles();
        if (leftovers!=null) for (File f:leftovers) f.delete();
    }
    private void reply(String call, boolean ok, String value) {
        page.evaluateJavascript("window.practiceMicReply?.("+JSONObject.quote(call)+","+ok+","+JSONObject.quote(value)+")",null);
    }
    void command(String op,String call,String take) {
        if (call==null || take==null || !call.matches("[a-f0-9]{32}") || !take.matches("[a-f0-9]{32}")) return;
        if ("permission".equals(op)) {
            if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED) {
                reply(call,true,""); return;
            }
            if (permissionReply!=null) { reply(call,false,"请先完成麦克风授权。"); return; }
            permissionReply=call;
            activity.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},PERMISSION);
        } else if ("start".equals(op)) {
            if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED) {
                reply(call,false,"请在系统设置中允许开口练使用麦克风。"); return;
            }
            if (active!=null) { reply(call,false,"上一段录音正在结束，请稍后重试。"); return; }
            try {
                begin(take,MediaRecorder.AudioSource.MIC);
            } catch (IOException | RuntimeException first) {
                try { begin(take,MediaRecorder.AudioSource.DEFAULT); }
                catch (IOException | RuntimeException failed) { reply(call,false,"麦克风暂时无法录音，请检查系统麦克风开关或其他录音应用后重试。");return; }
            }
            reply(call,true,"");
        } else if ("stop".equals(op)) {
            if (take.equals(active)) finish();
            boolean saved=finished.containsKey(take);
            reply(call,saved,saved ? take : "没有录到可播放的声音，请重新录一次。");
        } else if ("release".equals(op)) {
            File file=finished.remove(take);
            if (file!=null) file.delete();
            reply(call,true,"");
        }
    }
    void permissionResult(boolean granted) {
        String call=permissionReply;
        permissionReply=null;
        if (call!=null) reply(call,granted,granted ? "" : "请在系统设置中允许开口练使用麦克风，再回来重试。");
    }
    private void begin(String take,int source) throws IOException {
        File file=File.createTempFile("take-", ".m4a", clips);
        MediaRecorder mic=new MediaRecorder();
        try {
            mic.setAudioSource(source);
            mic.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            mic.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            mic.setAudioChannels(1);
            mic.setAudioEncodingBitRate(64000);
            mic.setOutputFile(file.getAbsolutePath());
            mic.setOnErrorListener((instance,what,extra)-> {if(instance==recorder) interrupt();});
            mic.prepare(); mic.start();
            recorder=mic; output=file; active=take;
        } catch (IOException | RuntimeException error) {
            mic.release(); file.delete(); throw error;
        }
    }
    private void finish() {
        MediaRecorder mic=recorder;
        if (mic==null) return;
        String key=active;
        File file=output;
        recorder=null; active=null; output=null;
        try {
            mic.stop();
            if (file.length()>0) finished.put(key,file);
            else file.delete();
        } catch (RuntimeException tooShort) { file.delete(); }
        finally { mic.release(); }
    }
    void interrupt() {
        if (active==null) return;
        String key=active;
        finish();
        page.evaluateJavascript("window.practiceMicInterrupted?.("+JSONObject.quote(key)+")",null);
    }
    WebResourceResponse recording(String filename) {
        if (!filename.matches("[a-f0-9]{32}\\.m4a")) return null;
        File file=finished.get(filename.substring(0,32));
        if (file==null) return null;
        try {
            WebResourceResponse res=new WebResourceResponse("audio/mp4",null,new FileInputStream(file));
            res.setResponseHeaders(java.util.Collections.singletonMap("Cache-Control","no-store"));
            return res;
        } catch (IOException error) { return null; }
    }
    void close() {
        finish();
        for (File file:finished.values()) file.delete();
        finished.clear();
    }
}
