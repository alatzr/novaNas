package com.swordfish.libretrodroid;

public final class Controller {
    public int id;
    public String description;

    public Controller() {
        this(0, "");
    }

    public Controller(int id, String description) {
        this.id = id;
        this.description = description != null ? description : "";
    }

    public int getId() {
        return id;
    }

    public String getDescription() {
        return description;
    }
}
