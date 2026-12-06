#!/usr/bin/env python3
"""NovaNAS - Lightweight Personal NAS Portal for Android/Termux.

Thin compatibility entrypoint backed by the layered `novanas/backend/` package.
Preserves CLI execution (`python3 ~/novanas/server.py`) and top-level helper exports.
"""

import os
import sys

_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
if _THIS_DIR not in sys.path:
    sys.path.insert(0, _THIS_DIR)

from backend.app import create_handler_class, create_router, create_server, run_server
from backend.core.auth import (
    is_authenticated_headers,
    is_wan_protected_lan_path,
    is_wan_request,
    make_media_token,
    make_session_token,
    verify_media_token,
    verify_password,
    verify_session_token,
)
from backend.core.config import (
    AI_CONFIG_PATH,
    AI_HISTORY_PATH,
    AUDIO_EXTS,
    BASE_DIR,
    CLIPBOARD_DIR,
    CLIPBOARD_MAX_BYTES,
    CLIPBOARD_TTL,
    COMIC_ARCHIVE_EXTS,
    COMIC_FAVS_PATH,
    COMIC_PROGRESS_PATH,
    COMIC_SOURCES_PATH,
    COMICS_ROOT,
    CONFIG,
    CONFIG_PATH,
    DATA_DIR,
    DEFAULT_PASSWORD,
    HAS_PIL,
    HOME_DIR,
    HOST,
    IMAGE_EXTS,
    IPTV_CONFIG_PATH,
    IPTV_FAVS_PATH,
    MANGADEX_API,
    NAS_ROOT,
    NOTES_PATH,
    PICA_CONFIG_PATH,
    PORT,
    ROOTCTL_TOKEN_PATH,
    ROOTCTL_URL,
    STATIC_DIR,
    SUBTITLE_DIR_NAMES,
    SUBTITLE_EXTS,
    TEXT_EXTS,
    THUMB_DIR,
    VENERA_RUNNER,
    VENERA_SOURCES_DIR,
    VIDEO_EXTS,
    _rootctl_req,
    hash_password,
    load_or_init_config,
    save_config,
)
from backend.core.http import (
    NovaNASHandler as _BaseNovaNASHandler,
    accepts_gzip,
    prepare_static_gzip,
)
from backend.core.storage import (
    _dir_size,
    _format_size_short,
    _nat_key,
    _natural_sort_key,
    detect_external_sd,
    file_category,
    list_all_dirs,
    load_json_file,
    safe_nas_path,
    save_json_file,
    search_nas_files,
    staged_upload,
    to_rel_path,
    unique_dest_path,
)
from backend.core.telemetry import (
    check_proc,
    clear_thumb_cache,
    control_service,
    get_lan_ip,
    get_services_status,
    get_storage_breakdown,
    get_thumb_stats,
    read_battery,
    read_cpu_percent,
    read_disk,
    read_memory,
    read_net_speed,
    read_service_log,
    read_uptime,
)
from backend.services.ai_service import (
    AI_DEFAULT_CONFIG,
    AI_TOOLS_SPEC,
    ai_list_models,
    get_nano_agent,
    load_ai_config,
    run_ai_agent_chat,
    save_ai_config,
)
from backend.services.clipboard_service import (
    _start_clipboard_gc_loop,
    append_clipboard_note,
    cleanup_expired_notes,
)
from backend.services.comics_service import (
    _build_pica_opener,
    get_local_comic_detail,
    load_pica_config,
    save_pica_config,
    scan_local_comics,
)
from backend.services.iptv_tvbox_service import (
    IPTV_BUILTIN_SOURCES,
    build_tvbox_config,
    build_tvbox_live_txt,
    build_tvbox_photos,
    build_tvbox_vod,
    favorite_channels,
    get_iptv_playlist_text,
    get_or_create_photo_mp4,
    load_iptv_config,
    parse_m3u_channels,
    rewrite_m3u8_content,
    save_iptv_config,
)
from backend.services.media_service import (
    extract_video_frame,
    find_video_subtitles,
    get_or_create_thumb,
    scan_media,
    subtitle_to_vtt,
)

# Pre-bound default router & handler class for direct imports (e.g., tests or WSGI-like inspection)
ROUTER = create_router()
NovaNASHandler = create_handler_class(ROUTER)


def main():
    run_server()


if __name__ == "__main__":
    main()
