package com.novanas.tv;

import android.content.Context;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Pure-stdlib HTTP client for NovaNAS /api/games/* ROM caching, cloud saves, and play stats.
 */
public class CloudSaveClient {
    private static final String TAG = "NovaCloudSave";
    private static final int CONNECT_TIMEOUT_MS = 8000;
    private static final int READ_TIMEOUT_MS = 30000;

    public interface ProgressListener {
        void onProgress(long done, long total, String stage);
    }

    public static final class SaveEntry {
        public final String slot;
        public final String label;
        public final String version;
        public final boolean exists;
        public final long size;
        public final long mtime;

        public SaveEntry(String slot, String label, String version, boolean exists, long size, long mtime) {
            this.slot = slot;
            this.label = label;
            this.version = version;
            this.exists = exists;
            this.size = size;
            this.mtime = mtime;
        }
    }

    public static final class SaveListResult {
        public final List<SaveEntry> slots = new ArrayList<SaveEntry>();
        public SaveEntry battery;
        public String error;
    }

    private final String baseUrl;
    private final String cookieHeader;

    public CloudSaveClient(String baseUrl, String cookieHeader) {
        String u = baseUrl == null ? "http://192.168.1.222:8888" : baseUrl.trim();
        while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
        this.baseUrl = u;
        this.cookieHeader = cookieHeader == null ? "" : cookieHeader;
    }

    private HttpURLConnection openConn(String fullUrl, String method) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(fullUrl).openConnection();
        conn.setRequestMethod(method);
        conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
        conn.setReadTimeout(READ_TIMEOUT_MS);
        conn.setUseCaches(false);
        conn.setInstanceFollowRedirects(true);
        if (!cookieHeader.isEmpty()) {
            conn.setRequestProperty("Cookie", cookieHeader);
        }
        return conn;
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) >= 0) {
            if (n > 0) bos.write(buf, 0, n);
        }
        return bos.toByteArray();
    }

    public SaveListResult fetchSaveList(String saveId, String gameId) {
        SaveListResult res = new SaveListResult();
        try {
            String url = baseUrl + "/api/games/saves?id=" + URLEncoder.encode(saveId, "UTF-8");
            HttpURLConnection conn = openConn(url, "GET");
            try {
                int code = conn.getResponseCode();
                if (code != 200) {
                    res.error = "HTTP " + code;
                    return res;
                }
                String body = new String(readAll(conn.getInputStream()), StandardCharsets.UTF_8);
                JSONObject obj = new JSONObject(body);
                JSONArray arr = obj.optJSONArray("saves");
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject item = arr.optJSONObject(i);
                        if (item == null) continue;
                        res.slots.add(new SaveEntry(
                                item.optString("slot", String.valueOf(i)),
                                item.optString("label", "存档"),
                                item.optString("version", "0"),
                                item.optBoolean("exists", false),
                                item.optLong("size", 0),
                                Math.round(item.optDouble("mtime", 0))
                        ));
                    }
                }
            } finally {
                conn.disconnect();
            }
        } catch (Throwable t) {
            Log.w(TAG, "fetchSaveList err", t);
            res.error = t.getMessage();
        }

        // Also query battery SRAM slot ({gameId}-battery)
        try {
            String batId = gameId + "-battery";
            String url = baseUrl + "/api/games/saves?id=" + URLEncoder.encode(batId, "UTF-8");
            HttpURLConnection conn = openConn(url, "GET");
            try {
                if (conn.getResponseCode() == 200) {
                    String body = new String(readAll(conn.getInputStream()), StandardCharsets.UTF_8);
                    JSONObject obj = new JSONObject(body);
                    JSONArray arr = obj.optJSONArray("saves");
                    if (arr != null) {
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject item = arr.optJSONObject(i);
                            if (item == null) continue;
                            if ("1".equals(item.optString("slot")) && item.optBoolean("exists", false)) {
                                res.battery = new SaveEntry(
                                        "1",
                                        "电池存档",
                                        item.optString("version", "0"),
                                        true,
                                        item.optLong("size", 0),
                                        Math.round(item.optDouble("mtime", 0))
                                );
                                break;
                            }
                        }
                    }
                }
            } finally {
                conn.disconnect();
            }
        } catch (Throwable ignored) {}
        return res;
    }

    public byte[] downloadSave(String saveId, String slot) {
        try {
            String url = baseUrl + "/api/games/save?id=" + URLEncoder.encode(saveId, "UTF-8")
                    + "&slot=" + URLEncoder.encode(slot, "UTF-8");
            HttpURLConnection conn = openConn(url, "GET");
            try {
                if (conn.getResponseCode() != 200) return null;
                byte[] data = readAll(conn.getInputStream());
                return data.length > 0 ? data : null;
            } finally {
                conn.disconnect();
            }
        } catch (Throwable t) {
            Log.w(TAG, "downloadSave failed slot=" + slot, t);
            return null;
        }
    }

    public String uploadSave(String saveId, String slot, byte[] data, String version) {
        if (data == null || data.length == 0) return null;
        String v = doUploadSave(saveId, slot, data, version);
        if (v == null && version != null && !version.isEmpty()) {
            // Retry without version lock on cross-device conflict so TV saves never silently fail
            v = doUploadSave(saveId, slot, data, "");
        }
        return v;
    }

    private String doUploadSave(String saveId, String slot, byte[] data, String version) {
        try {
            String url = baseUrl + "/api/games/save?id=" + URLEncoder.encode(saveId, "UTF-8")
                    + "&slot=" + URLEncoder.encode(slot, "UTF-8");
            if (version != null && !version.isEmpty()) {
                url += "&version=" + URLEncoder.encode(version, "UTF-8");
            }
            HttpURLConnection conn = openConn(url, "POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/octet-stream");
            conn.setFixedLengthStreamingMode(data.length);
            try {
                OutputStream out = conn.getOutputStream();
                out.write(data);
                out.flush();
                out.close();
                int code = conn.getResponseCode();
                if (code == 200) {
                    String body = new String(readAll(conn.getInputStream()), StandardCharsets.UTF_8);
                    JSONObject obj = new JSONObject(body);
                    return obj.optString("version", "ok");
                }
                Log.w(TAG, "uploadSave HTTP " + code + " slot=" + slot);
                return null;
            } finally {
                conn.disconnect();
            }
        } catch (Throwable t) {
            Log.w(TAG, "uploadSave err slot=" + slot, t);
            return null;
        }
    }

    public void reportPlayStart(final String gameId) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                postMetaJson(gameId, "start", 0);
            }
        }, "NovaPlayStart").start();
    }

    public void reportPlayPing(final String gameId, final int seconds) {
        if (seconds <= 0) return;
        postMetaJson(gameId, "ping", Math.min(600, seconds));
    }

    private void postMetaJson(String gameId, String action, int seconds) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("id", gameId);
            obj.put("action", action);
            if ("ping".equals(action)) {
                obj.put("seconds", seconds);
            }
            byte[] payload = obj.toString().getBytes(StandardCharsets.UTF_8);
            HttpURLConnection conn = openConn(baseUrl + "/api/games/meta", "POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setFixedLengthStreamingMode(payload.length);
            try {
                OutputStream out = conn.getOutputStream();
                out.write(payload);
                out.flush();
                out.close();
                conn.getResponseCode();
            } finally {
                conn.disconnect();
            }
        } catch (Throwable ignored) {}
    }

    private static Set<String> allowedExtsForCore(String core) {
        String c = core == null ? "" : core.toLowerCase(Locale.US);
        if ("gba".equals(c)) return new HashSet<String>(Arrays.asList(".gba", ".agb", ".bin"));
        if ("gb".equals(c) || "gbc".equals(c)) return new HashSet<String>(Arrays.asList(".gb", ".gbc", ".sgb"));
        if ("nds".equals(c)) return new HashSet<String>(Arrays.asList(".nds", ".dsi"));
        if ("nes".equals(c) || "fc".equals(c)) return new HashSet<String>(Arrays.asList(".nes", ".fds", ".unf", ".unif"));
        if ("snes".equals(c) || "sfc".equals(c)) return new HashSet<String>(Arrays.asList(".sfc", ".smc", ".fig", ".swc"));
        if ("psx".equals(c) || "ps1".equals(c)) return new HashSet<String>(Arrays.asList(".m3u", ".cue", ".chd", ".pbp", ".iso", ".img", ".bin"));
        return new HashSet<String>(Arrays.asList(".gba", ".gb", ".gbc", ".nds", ".nes", ".sfc", ".smc", ".fig", ".chd", ".pbp", ".cue", ".iso"));
    }

    private static boolean isPsxCore(String core) {
        String c = core == null ? "" : core.toLowerCase(Locale.US);
        return "psx".equals(c) || "ps1".equals(c);
    }

    private static int psxExtPriority(String name) {
        String low = name.toLowerCase(Locale.US);
        if (low.endsWith(".m3u")) return 1;
        if (low.endsWith(".cue")) return 2;
        if (low.endsWith(".chd")) return 3;
        if (low.endsWith(".pbp")) return 4;
        if (low.endsWith(".iso")) return 5;
        if (low.endsWith(".img")) return 6;
        if (low.endsWith(".bin")) return 7;
        return 99;
    }

    private static File pickBestRomFile(File dir, String core, Set<String> validExts) {
        File[] files = dir.listFiles();
        if (files == null) return null;
        File best = null;
        int bestRank = Integer.MAX_VALUE;
        for (File f : files) {
            if (!f.isFile() || f.length() <= 0 || f.getName().endsWith(".part")) continue;
            if (!hasExt(f.getName(), validExts)) continue;
            int rank = isPsxCore(core) ? psxExtPriority(f.getName()) : 1;
            if (best == null || rank < bestRank) {
                best = f;
                bestRank = rank;
            }
        }
        return best;
    }

    public void syncPsxBios(File systemDir) {
        if (systemDir == null) return;
        if (!systemDir.exists()) //noinspection ResultOfMethodCallIgnored
            systemDir.mkdirs();
        String[] names = new String[]{"scph5501.bin", "scph5500.bin", "scph5502.bin"};
        for (String name : names) {
            File target = new File(systemDir, name);
            if (target.isFile() && target.length() > 0) {
                continue;
            }
            try {
                HttpURLConnection conn = openConn(baseUrl + "/api/games/bios/" + name, "GET");
                try {
                    if (conn.getResponseCode() == 200) {
                        byte[] data = readAll(conn.getInputStream());
                        if (data.length > 0) {
                            FileOutputStream fos = new FileOutputStream(target);
                            try {
                                fos.write(data);
                                fos.flush();
                            } finally {
                                fos.close();
                            }
                            Log.i(TAG, "Synced PS1 BIOS: " + name + " (" + data.length + " B)");
                        }
                    }
                } finally {
                    conn.disconnect();
                }
            } catch (Throwable ignored) {
                // Silent fallback to PCSX-ReARMed built-in HLE BIOS
            }
        }
    }

    public static long getRomCacheBytes(Context context) {
        long total = 0L;
        File extDir = context.getExternalFilesDir("roms");
        if (extDir != null && extDir.exists()) total += dirSizeRecursive(extDir);
        File intDir = new File(context.getFilesDir(), "roms");
        if (intDir.exists() && (extDir == null || !intDir.getAbsolutePath().equals(extDir.getAbsolutePath()))) {
            total += dirSizeRecursive(intDir);
        }
        return total;
    }

    private static long dirSizeRecursive(File f) {
        if (f == null || !f.exists()) return 0L;
        if (f.isFile()) return f.length();
        long sum = 0L;
        File[] children = f.listFiles();
        if (children != null) {
            for (File c : children) sum += dirSizeRecursive(c);
        }
        return sum;
    }

    public static long clearRomCache(Context context) {
        long bytes = 0L;
        File extDir = context.getExternalFilesDir("roms");
        if (extDir != null && extDir.exists()) {
            bytes += dirSizeRecursive(extDir);
            deleteRecursive(extDir);
        }
        File intDir = new File(context.getFilesDir(), "roms");
        if (intDir.exists() && (extDir == null || !intDir.getAbsolutePath().equals(extDir.getAbsolutePath()))) {
            bytes += dirSizeRecursive(intDir);
            deleteRecursive(intDir);
        }
        return bytes;
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    public File ensureLocalRom(
            Context context,
            String gameId,
            String romRev,
            String core,
            String filename,
            String rawPath,
            ProgressListener listener
    ) throws IOException {
        return ensureLocalRom(context, gameId, romRev, core, filename, rawPath, listener, null);
    }

    public File ensureLocalRom(
            Context context,
            String gameId,
            String romRev,
            String core,
            String filename,
            String rawPath,
            ProgressListener listener,
            java.util.concurrent.atomic.AtomicBoolean cancelled
    ) throws IOException {
        File baseDir = context.getExternalFilesDir("roms");
        if (baseDir == null) baseDir = new File(context.getFilesDir(), "roms");
        String safeKey = (gameId + "_" + (romRev == null ? "0" : romRev)).replaceAll("[^a-zA-Z0-9_-]", "");
        File cacheDir = new File(baseDir, safeKey);
        if (!cacheDir.exists()) cacheDir.mkdirs();

        Set<String> validExts = allowedExtsForCore(core);
        // Check existing extracted ROM cache
        File cached = pickBestRomFile(cacheDir, core, validExts);
        if (cached != null) {
            if (listener != null) listener.onProgress(cached.length(), cached.length(), "已命中本地缓存，秒进游戏…");
            return cached;
        }

        // Download from fast /api/games/rom/<fn>?id=<id>, fallback /api/files/raw?path=<rawPath>
        String encName = URLEncoder.encode(filename, "UTF-8").replace("+", "%20");
        String primaryUrl = baseUrl + "/api/games/rom/" + encName + "?id=" + URLEncoder.encode(gameId, "UTF-8");
        String fallbackUrl = baseUrl + "/api/files/raw?path=" + URLEncoder.encode(rawPath, "UTF-8");

        File dlFile = new File(cacheDir, sanitizeFilename(filename) + ".part");
        try {
            downloadFile(primaryUrl, dlFile, listener, "正在下载游戏 ROM…", cancelled);
        } catch (IOException firstErr) {
            if (cancelled != null && cancelled.get()) {
                //noinspection ResultOfMethodCallIgnored
                dlFile.delete();
                throw firstErr;
            }
            Log.w(TAG, "primary ROM url failed, trying fallback", firstErr);
            try {
                downloadFile(fallbackUrl, dlFile, listener, "正在通过备用通道下载 ROM…", cancelled);
            } catch (IOException secondErr) {
                //noinspection ResultOfMethodCallIgnored
                dlFile.delete();
                throw secondErr;
            }
        }

        boolean isZip = filename.toLowerCase(Locale.US).endsWith(".zip") || looksLikeZip(dlFile);
        if (isZip) {
            if (listener != null) listener.onProgress(1, 1, "正在高速解压 ROM…");
            File extracted = isPsxCore(core)
                    ? unzipAllAndPickBest(dlFile, cacheDir, core, validExts)
                    : unzipFirstRom(dlFile, cacheDir, validExts);
            // Delete temp zip part after successful extraction
            //noinspection ResultOfMethodCallIgnored
            dlFile.delete();
            if (extracted == null || extracted.length() == 0) {
                throw new IOException("ZIP 压缩包内未找到匹配的 ROM 文件");
            }
            return extracted;
        } else {
            File target = new File(cacheDir, sanitizeFilename(filename));
            if (target.exists()) //noinspection ResultOfMethodCallIgnored
                target.delete();
            if (!dlFile.renameTo(target)) {
                throw new IOException("保存 ROM 到缓存失败");
            }
            return target;
        }
    }

    private void downloadFile(String url, File dest, ProgressListener listener, String stage, java.util.concurrent.atomic.AtomicBoolean cancelled) throws IOException {
        HttpURLConnection conn = openConn(url, "GET");
        conn.setReadTimeout(120000);
        boolean ok = false;
        try {
            int code = conn.getResponseCode();
            if (code != 200) {
                throw new IOException("下载失败 HTTP " + code);
            }
            long total = conn.getContentLengthLong();
            long done = 0;
            long lastNotify = 0;
            InputStream in = conn.getInputStream();
            FileOutputStream out = new FileOutputStream(dest);
            try {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) >= 0) {
                    if (cancelled != null && cancelled.get()) {
                        throw new IOException("已取消下载");
                    }
                    if (n > 0) {
                        out.write(buf, 0, n);
                        done += n;
                        long now = System.currentTimeMillis();
                        if (listener != null && (now - lastNotify > 120 || done == total)) {
                            lastNotify = now;
                            listener.onProgress(done, total, stage);
                        }
                    }
                }
                out.flush();
                ok = true;
            } finally {
                out.close();
                in.close();
            }
        } finally {
            conn.disconnect();
            if (!ok && dest.exists()) {
                //noinspection ResultOfMethodCallIgnored
                dest.delete();
            }
        }
    }

    private static boolean hasExt(String name, Set<String> exts) {
        String low = name.toLowerCase(Locale.US);
        for (String ext : exts) {
            if (low.endsWith(ext)) return true;
        }
        return false;
    }

    private static String sanitizeFilename(String name) {
        if (name == null || name.isEmpty()) return "game.rom";
        return name.replaceAll("[\\\\/:*?\"<>|]", "_");
    }

    private static boolean looksLikeZip(File file) {
        if (!file.isFile() || file.length() < 4) return false;
        FileInputStream fis = null;
        try {
            fis = new FileInputStream(file);
            byte[] sig = new byte[4];
            if (fis.read(sig) == 4) {
                return sig[0] == 'P' && sig[1] == 'K' && sig[2] == 3 && sig[3] == 4;
            }
        } catch (Throwable ignored) {
        } finally {
            if (fis != null) try { fis.close(); } catch (IOException ignored) {}
        }
        return false;
    }

    private static File unzipAllAndPickBest(File zipFile, File outDir, String core, Set<String> validExts) throws IOException {
        FileInputStream fis = new FileInputStream(zipFile);
        ZipInputStream zis = new ZipInputStream(fis);
        try {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (entry.isDirectory()) {
                    zis.closeEntry();
                    continue;
                }
                String entryName = new File(entry.getName()).getName();
                String low = entryName.toLowerCase(Locale.US);
                if (entryName.startsWith(".") || low.endsWith(".txt") || low.endsWith(".nfo") || low.endsWith(".md")) {
                    zis.closeEntry();
                    continue;
                }
                File target = new File(outDir, sanitizeFilename(entryName));
                FileOutputStream fos = new FileOutputStream(target);
                try {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = zis.read(buf)) >= 0) {
                        if (n > 0) fos.write(buf, 0, n);
                    }
                    fos.flush();
                } finally {
                    fos.close();
                }
                zis.closeEntry();
            }
        } finally {
            zis.close();
        }
        return pickBestRomFile(outDir, core, validExts);
    }

    private static File unzipFirstRom(File zipFile, File outDir, Set<String> validExts) throws IOException {
        FileInputStream fis = new FileInputStream(zipFile);
        ZipInputStream zis = new ZipInputStream(fis);
        File fallbackCandidate = null;
        try {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (entry.isDirectory()) {
                    zis.closeEntry();
                    continue;
                }
                String entryName = new File(entry.getName()).getName();
                if (entryName.startsWith(".") || entryName.toLowerCase(Locale.US).endsWith(".txt")
                        || entryName.toLowerCase(Locale.US).endsWith(".nfo")) {
                    zis.closeEntry();
                    continue;
                }
                boolean matches = hasExt(entryName, validExts);
                if (!matches && fallbackCandidate != null) {
                    zis.closeEntry();
                    continue;
                }
                File target = new File(outDir, sanitizeFilename(entryName));
                FileOutputStream fos = new FileOutputStream(target);
                try {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = zis.read(buf)) >= 0) {
                        if (n > 0) fos.write(buf, 0, n);
                    }
                    fos.flush();
                } finally {
                    fos.close();
                }
                zis.closeEntry();
                if (matches) {
                    return target;
                }
                fallbackCandidate = target;
            }
        } finally {
            zis.close();
        }
        return fallbackCandidate;
    }

    public static String fmtBytes(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return String.format(Locale.US, "%.0f KB", bytes / 1024.0);
        return String.format(Locale.US, "%.2f MB", bytes / (1024.0 * 1024.0));
    }

    public static String fmtRelativeTime(long epochSec) {
        if (epochSec <= 0) return "";
        long diff = Math.max(0, System.currentTimeMillis() / 1000L - epochSec);
        if (diff < 60) return "刚刚";
        if (diff < 3600) return (diff / 60) + "分钟前";
        if (diff < 86400) return (diff / 3600) + "小时前";
        if (diff < 86400L * 30) return (diff / 86400) + "天前";
        return (diff / (86400L * 30)) + "个月前";
    }
}
