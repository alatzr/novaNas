package com.swordfish.libretrodroid;

import java.util.HashMap;
import java.util.Map;

public final class GLRetroShader {
    public int type;
    public Map<String, String> params;

    public GLRetroShader(int type) {
        this(type, new HashMap<String, String>());
    }

    public GLRetroShader(int type, Map<String, String> params) {
        this.type = type;
        this.params = params != null ? params : new HashMap<String, String>();
    }

    public int getType() {
        return type;
    }

    public Map<String, String> getParams() {
        return params;
    }
}
