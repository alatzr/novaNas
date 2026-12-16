import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.media.audiofx.AutomaticGainControl;
import android.media.audiofx.NoiseSuppressor;
import android.os.Looper;
import android.os.Process;

import java.io.InputStream;
import java.io.OutputStream;

/**
 * NovaAudioDaemon — Ultra-low-latency native Android Audio Capture & Speaker Playback daemon.
 * Compiled alongside NovaCamDaemon into nova_cam.dex (zero third-party APK).
 *
 * Modes:
 *   1) capture [sampleRate=16000] [gainPercent=220]
 *      Captures mono 16-bit PCM from phone microphone, applies soft-clipped gain,
 *      encodes to G.711 u-law (8-bit, 16 KB/s at 16 kHz), and streams raw u-law
 *      20ms packets (320 bytes @ 16 kHz) directly to stdout with zero extra buffering.
 *
 *   2) play_ulaw [sampleRate=16000]
 *      Reads raw mono 8-bit G.711 u-law from stdin (immune to byte-alignment drift
 *      and 50% smaller than PCM16), decodes via fast 256-entry LUT, and plays
 *      immediately through the phone loudspeaker via low-latency AudioTrack.
 *
 *   3) play [sampleRate=16000]
 *      Reads raw mono 16-bit little-endian PCM from stdin (with odd-byte carry
 *      protection) and plays through the phone loudspeaker (used by TTS).
 */
public class NovaAudioDaemon {
    private static final int BIAS = 0x84;
    private static final int CLIP = 32635;
    private static final int[] SEG_END = new int[]{
            0xFF, 0x1FF, 0x3FF, 0x7FF, 0xFFF, 0x1FFF, 0x3FFF, 0x7FFF
    };
    private static final short[] ULAW_DECODE_LUT = new short[256];

    static {
        for (int i = 0; i < 256; i++) {
            int u = (~i) & 0xFF;
            int sign = u & 0x80;
            int exp = (u >> 4) & 0x07;
            int mant = u & 0x0F;
            int val = ((mant << 3) + BIAS) << exp;
            val -= BIAS;
            ULAW_DECODE_LUT[i] = (short) (sign != 0 ? -val : val);
        }
    }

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
        try {
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO);
        } catch (Throwable ignore) {}

        int minBuf = AudioRecord.getMinBufferSize(
                sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        // Tight ~100ms hardware ring for low capture latency without drops
        int bufBytes = Math.max(minBuf * 2, (sampleRate / 10) * 2);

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

        // 20ms chunks (320 samples @ 16kHz = 320 bytes u-law) for sub-80ms capture latency
        final int chunkSamples = Math.max(160, sampleRate / 50);
        final short[] pcm = new short[chunkSamples];
        final byte[] ulaw = new byte[chunkSamples];
        final float gain = Math.max(0.5f, Math.min(6.0f, gainPct / 100.0f));
        final OutputStream out = System.out;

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

    private static AudioTrack openLowLatencyTrack(int sampleRate) {
        int minBuf = AudioTrack.getMinBufferSize(
                sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        // Keep AudioTrack hardware buffer tight (~100-120ms) to minimize talkback lag
        int targetBuf = Math.max(minBuf, (sampleRate / 10) * 2);
        AudioTrack trk = new AudioTrack(
                AudioManager.STREAM_MUSIC, sampleRate,
                AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT,
                targetBuf, AudioTrack.MODE_STREAM);
        if (trk.getState() != AudioTrack.STATE_INITIALIZED) {
            try { trk.release(); } catch (Throwable ignore) {}
            return null;
        }
        return trk;
    }

    private static void runPlayUlaw(int sampleRate) throws Exception {
        try {
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO);
        } catch (Throwable ignore) {}

        AudioTrack trk = openLowLatencyTrack(sampleRate);
        if (trk == null) {
            System.err.println("AUDIO_PLAY_INIT_FAILED");
            System.exit(2);
            return;
        }
        trk.play();
        System.err.println("AUDIO_READY mode=play_ulaw sr=" + sampleRate);
        System.err.flush();

        InputStream in = System.in;
        byte[] ubuf = new byte[640]; // 40ms @ 16kHz u-law
        short[] pcm = new short[640];
        try {
            int n;
            while ((n = in.read(ubuf)) > 0) {
                for (int i = 0; i < n; i++) {
                    pcm[i] = ULAW_DECODE_LUT[ubuf[i] & 0xFF];
                }
                trk.write(pcm, 0, n);
            }
            try { Thread.sleep(80); } catch (Throwable ignore) {}
        } finally {
            try { trk.stop(); trk.release(); } catch (Throwable ignore) {}
        }
    }

    private static void runPlayPcm(int sampleRate) throws Exception {
        try {
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO);
        } catch (Throwable ignore) {}

        AudioTrack trk = openLowLatencyTrack(sampleRate);
        if (trk == null) {
            System.err.println("AUDIO_PLAY_INIT_FAILED");
            System.exit(2);
            return;
        }
        trk.play();
        System.err.println("AUDIO_READY mode=play sr=" + sampleRate);
        System.err.flush();

        InputStream in = System.in;
        byte[] buf = new byte[1281]; // +1 byte slot for odd-byte carry
        boolean hasCarry = false;
        byte carry = 0;
        try {
            int n;
            while ((n = in.read(buf, hasCarry ? 1 : 0, 1280)) > 0) {
                int total = n + (hasCarry ? 1 : 0);
                if (hasCarry) {
                    buf[0] = carry;
                    hasCarry = false;
                }
                int even = total & ~1;
                if (even > 0) {
                    trk.write(buf, 0, even);
                }
                if ((total & 1) != 0) {
                    carry = buf[total - 1];
                    hasCarry = true;
                }
            }
            try { Thread.sleep(80); } catch (Throwable ignore) {}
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
            if ("play_ulaw".equals(mode)) {
                runPlayUlaw(sr);
            } else if ("play".equals(mode)) {
                runPlayPcm(sr);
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
