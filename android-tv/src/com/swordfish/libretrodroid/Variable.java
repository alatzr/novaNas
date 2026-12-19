package com.swordfish.libretrodroid;

public final class Variable {
    public String key;
    public String value;
    public String description;

    public Variable() {
        this("", "", "");
    }

    public Variable(String key, String value, String description) {
        this.key = key != null ? key : "";
        this.value = value != null ? value : "";
        this.description = description != null ? description : "";
    }

    public String getKey() {
        return key;
    }

    public String getValue() {
        return value;
    }

    public String getDescription() {
        return description;
    }

    @Override
    public String toString() {
        return "Variable{key='" + key + "', value='" + value + "'}";
    }
}
