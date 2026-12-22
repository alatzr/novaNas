#include "osk.hpp"

#include <cstring>
#include <psp2/common_dialog.h>
#include <psp2/ime_dialog.h>
#include <psp2/types.h>
#include <vector>
#include <vita2d.h>

static void utf8_to_utf16(const std::string& src, std::vector<SceWChar16>& dst, int max_chars) {
    dst.clear();
    size_t i = 0;
    while (i < src.size() && static_cast<int>(dst.size()) < max_chars) {
        unsigned char c = static_cast<unsigned char>(src[i]);
        uint32_t cp = 0;
        if (c < 0x80) {
            cp = c;
            i += 1;
        } else if ((c & 0xE0) == 0xC0 && i + 1 < src.size()) {
            cp = ((c & 0x1F) << 6) | (static_cast<unsigned char>(src[i + 1]) & 0x3F);
            i += 2;
        } else if ((c & 0xF0) == 0xE0 && i + 2 < src.size()) {
            cp = ((c & 0x0F) << 12) |
                 ((static_cast<unsigned char>(src[i + 1]) & 0x3F) << 6) |
                 (static_cast<unsigned char>(src[i + 2]) & 0x3F);
            i += 3;
        } else if ((c & 0xF8) == 0xF0 && i + 3 < src.size()) {
            cp = ((c & 0x07) << 18) |
                 ((static_cast<unsigned char>(src[i + 1]) & 0x3F) << 12) |
                 ((static_cast<unsigned char>(src[i + 2]) & 0x3F) << 6) |
                 (static_cast<unsigned char>(src[i + 3]) & 0x3F);
            i += 4;
        } else {
            i += 1;
            continue;
        }
        if (cp <= 0xFFFF) {
            dst.push_back(static_cast<SceWChar16>(cp));
        } else {
            cp -= 0x10000;
            dst.push_back(static_cast<SceWChar16>(0xD800 + (cp >> 10)));
            if (static_cast<int>(dst.size()) < max_chars) {
                dst.push_back(static_cast<SceWChar16>(0xDC00 + (cp & 0x3FF)));
            }
        }
    }
    dst.push_back(0);
}

static std::string utf16_to_utf8(const SceWChar16* src) {
    std::string out;
    if (!src) return out;
    for (int i = 0; src[i] != 0; ++i) {
        uint32_t cp = src[i];
        if (cp >= 0xD800 && cp <= 0xDBFF && src[i + 1] >= 0xDC00 && src[i + 1] <= 0xDFFF) {
            cp = 0x10000 + (((cp - 0xD800) << 10) | (src[++i] - 0xDC00));
        }
        if (cp < 0x80) {
            out.push_back(static_cast<char>(cp));
        } else if (cp < 0x800) {
            out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        } else if (cp < 0x10000) {
            out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        } else {
            out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        }
    }
    return out;
}

bool osk_input(const std::string& title_utf8,
               const std::string& initial_utf8,
               std::string& out_utf8,
               bool is_password,
               int max_chars) {
    if (max_chars < 1) max_chars = 64;
    if (max_chars > 256) max_chars = 256;

    std::vector<SceWChar16> title16;
    std::vector<SceWChar16> init16;
    std::vector<SceWChar16> buf16(static_cast<size_t>(max_chars) + 2, 0);
    utf8_to_utf16(title_utf8, title16, 64);
    utf8_to_utf16(initial_utf8, init16, max_chars);

    SceImeDialogParam param{};
    sceImeDialogParamInit(&param);
    param.supportedLanguages = 0x0001FFFF;
    param.languagesForced = SCE_FALSE;
    param.type = is_password ? SCE_IME_TYPE_BASIC_LATIN : SCE_IME_TYPE_DEFAULT;
    param.textBoxMode = is_password ? SCE_IME_DIALOG_TEXTBOX_MODE_PASSWORD : SCE_IME_DIALOG_TEXTBOX_MODE_DEFAULT;
    param.dialogMode = SCE_IME_DIALOG_DIALOG_MODE_DEFAULT;
    param.title = title16.data();
    param.maxTextLength = static_cast<SceUInt32>(max_chars);
    param.initialText = init16.data();
    param.inputTextBuffer = buf16.data();

    // Finish caller's open vita2d drawing scene cleanly before running IME dialog frames.
    vita2d_end_drawing();
    vita2d_swap_buffers();

    bool accepted = false;
    if (sceImeDialogInit(&param) >= 0) {
        while (true) {
            vita2d_start_drawing();
            vita2d_clear_screen();
            vita2d_end_drawing();
            vita2d_common_dialog_update();
            vita2d_swap_buffers();

            SceCommonDialogStatus st = sceImeDialogGetStatus();
            if (st == SCE_COMMON_DIALOG_STATUS_FINISHED) {
                SceImeDialogResult res{};
                sceImeDialogGetResult(&res);
                if (res.button == SCE_IME_DIALOG_BUTTON_ENTER) {
                    out_utf8 = utf16_to_utf8(buf16.data());
                    accepted = true;
                }
                sceImeDialogTerm();
                break;
            }
        }
    }

    // Resume an open vita2d drawing scene so callers can safely continue rendering and call end_drawing().
    vita2d_start_drawing();
    vita2d_clear_screen();
    return accepted;
}
