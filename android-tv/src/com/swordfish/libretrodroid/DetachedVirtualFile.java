package com.swordfish.libretrodroid;

public final class DetachedVirtualFile {
    public String virtualPath;
    public int fileDescriptor;

    public DetachedVirtualFile(String virtualPath, int fileDescriptor) {
        this.virtualPath = virtualPath;
        this.fileDescriptor = fileDescriptor;
    }

    public String getVirtualPath() {
        return virtualPath;
    }

    public int getFileDescriptor() {
        return fileDescriptor;
    }
}
