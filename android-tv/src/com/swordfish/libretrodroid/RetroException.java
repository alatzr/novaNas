package com.swordfish.libretrodroid;

public final class RetroException extends RuntimeException {
    private final int errorCode;

    public RetroException(int errorCode) {
        super("LibretroDroid error code: " + errorCode);
        this.errorCode = errorCode;
    }

    public int getErrorCode() {
        return errorCode;
    }
}
