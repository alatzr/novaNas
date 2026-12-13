import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.media.audiofx.AutomaticGainControl;
import android.media.audiofx.NoiseSuppressor;
import android.os.Looper;

import java.io.BufferedOutputStream;
import java.io.InputStream;

/**
 * NovaAudioDaemon — Ultra-low-latency native Android Audio Capture & Speaker Playback daemon.
 * Compiled alongside NovaCamDaemon into nova_cam.dex (zero third-party APK).
 *
 * Modes:
 *   1) capture [sampleRate=16000] [gainPercent=200]
 *      Captures mono 16-bit PCM from phone microphone, applies soft-clipped gain,
 *      encodes to G.711 u-law (8-bit, 16 KB/s at 16 kHz!), and streams raw u-law chunks
 *      directly to stdout (40ms / 640-byte packets) for sub-150ms live monitoring.
 *      Runs on-demand ONLY when a viewer clicks Listen (0% battery when muted).
 *
 *   2) play [sampleRate=16000]
 *      Reads raw mono 16-bit little-endian PCM from stdin and plays immediately through
 *      the phone's loudspeaker via AudioTrack (STREAM_MUSIC, MODE_STREAM).
 *      Exits cleanly on stdin EOF.
 */
public class NovaAudioDaemon {
    private static final int BIAS = 0x84;
    private static final int CLIP = 32635;
    private static final int[] SEG_END = new int[]{
            0xFF, 0x1FF, 0x3FF, 0x7FF, 0xFFF, 0x1FFF, 0x3FFF, 0x7FFF
    };

    private static byte linearToUlaw(int sample) {
        int sign = 0;
        if (sample < 0) {
            sample = -sample;
            sign = 0x80;
        }
        if (sample > CLIP) sample = CLIP;
        sample += BIAS;
        int seg = 0;
        while (seg < 8 && sample > SEG_END[seg]) seg++;
        if (seg >= 8) return (byte) (0x7F ^ sign);
        int uval = (seg << 4) | ((sample >> (seg + 3)) & 0x0F);
        return (byte) ((~(uval | sign)) & 0xFF);
    }

    private static int parseIntArg(String[] args, int idx, int def) {
        if (idx >= args.length) return def;
        try {
            return Integer.parseInt(args[idx].trim());
        } catch (Throwable t) {
            return def;
        }
    }

    private static void runCapture(int sampleRate, int gainPct) throws Exception {
        int minBuf = AudioRecord.getMinBufferSize(
                sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int bufBytes = Math.max(minBuf * 2, sampleRate / 5 * 2); // >= 200ms ring

        // Prefer CAMCORDER or MIC for clear ambient room monitoring
        AudioRecord rec = null;
        int[] sources = new int[]{
                MediaRecorder.AudioSource.MIC,
                MediaRecorder.AudioSource.CAMCORDER,
                MediaRecorder.AudioSource.VOICE_COMMUNICATION
        };
        for (int src : sources) {
            try {
                AudioRecord cand = new AudioRecord(
                        src, sampleRate, AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT, bufBytes);
                if (cand.getState() == AudioRecord.STATE_INITIALIZED) {
                    rec = cand;
                    break;
                }
                cand.release();
            } catch (Throwable ignore) {}
        }
        if (rec == null) {
            System.err.println("AUDIO_CAPTURE_INIT_FAILED");
            System.exit(2);
            return;
        }

        // Optional hardware AGC & Noise Suppressor for clear voice pickup
        int sid = rec.getAudioSessionId();
        try {
            if (AutomaticGainControl.isAvailable()) {
                AutomaticGainControl agc = AutomaticGainControl.create(sid);
                if (agc != null) agc.setEnabled(true);
            }
        } catch (Throwable ignore) {}
        try {
            if (NoiseSuppressor.isAvailable()) {
                NoiseSuppressor ns = NoiseSuppressor.create(sid);
                if (ns != null) ns.setEnabled(true);
            }
        } catch (Throwable ignore) {}

        final AudioRecord activeRec = rec;
        // Watch stdin EOF / QUIT so stopping the daemon is immediate
        Thread stopThread = new Thread(new Runnable() {
            public void run() {
                try {
                    byte[] tmp = new byte[64];
                    while (System.in.read(tmp) != -1) {
                        String s = new String(tmp);
                        if (s.contains("QUIT")) break;
                    }
                } catch (Throwable ignore) {
                } finally {
                    try { activeRec.stop(); activeRec.release(); } catch (Throwable ignore) {}
                    System.exit(0);
                }
            }
        }, "NovaAudioStop");
        stopThread.setDaemon(true);
        stopThread.start();

        rec.startRecording();
        System.err.println("AUDIO_READY mode=capture sr=" + sampleRate + " gain=" + gainPct);
        System.err.flush();

        final int chunkSamples = Math.max(320, sampleRate / 25); // 40ms chunks (640 samples @ 16kHz)
        final short[] pcm = new short[chunkSamples];
        final byte[] ulaw = new byte[chunkSamples];
        final float gain = Math.max(0.5f, Math.min(6.0f, gainPct / 100.0f));
        final BufferedOutputStream out = new BufferedOutputStream(System.out, 4096);

        try {
            while (true) {
                int n = rec.read(pcm, 0, chunkSamples);
                if (n <= 0) {
                    if (n < 0) break;
                    continue;
                }
                for (int i = 0; i < n; i++) {
                    int v = (int) (pcm[i] * gain);
                    if (v > 32767) v = 32767;
                    else if (v < -32768) v = -32768;
                    ulaw[i] = linearToUlaw(v);
                }
                out.write(ulaw, 0, n);
                out.flush();
            }
        } finally {
            try { rec.stop(); rec.release(); } catch (Throwable ignore) {}
        }
    }

    private static void runPlay(int sampleRate) throws Exception {
        int minBuf = AudioTrack.getMinBufferSize(
                sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int bufBytes = Math.max(minBuf * 2, sampleRate / 5 * 2);
        AudioTrack trk = new AudioTrack(
                AudioManager.STREAM_MUSIC, sampleRate,
                AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT,
                bufBytes, AudioTrack.MODE_STREAM);
        if (trk.getState() != AudioTrack.STATE_INITIALIZED) {
            System.err.println("AUDIO_PLAY_INIT_FAILED");
            System.exit(2);
            return;
        }
        trk.play();
        System.err.println("AUDIO_READY mode=play sr=" + sampleRate);
        System.err.flush();

        InputStream in = System.in;
        byte[] buf = new byte[3200]; // 100ms @ 16kHz 16-bit mono
        try {
            int n;
            while ((n = in.read(buf)) > 0) {
                // Ensure even byte count for 16-bit PCM frames
                int even = n & ~1;
                if (even > 0) {
                    trk.write(buf, 0, even);
                }
            }
            // Brief drain so last syllable isn't clipped
            try { Thread.sleep(120); } catch (Throwable ignore) {}
        } finally {
            try { trk.stop(); trk.release(); } catch (Throwable ignore) {}
        }
    }

    public static void main(String[] args) {
        try {
            Looper.prepareMainLooper();
            try {
                Class.forName("android.app.ActivityThread").getMethod("systemMain").invoke(null);
            } catch (Throwable ignore) {}

            String mode = (args.length > 0) ? args[0].trim().toLowerCase() : "capture";
            int sr = parseIntArg(args, 1, 16000);
            if ("play".equals(mode)) {
                runPlay(sr);
            } else {
                int gainPct = parseIntArg(args, 2, 220);
                runCapture(sr, gainPct);
            }
            System.exit(0);
        } catch (Throwable t) {
            t.printStackTrace(System.err);
            System.exit(2);
        }
    }
}
