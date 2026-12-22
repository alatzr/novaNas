cmake_minimum_required(VERSION 3.16)

if(NOT DEFINED CMAKE_TOOLCHAIN_FILE)
  if(DEFINED ENV{VITASDK})
    set(CMAKE_TOOLCHAIN_FILE "$ENV{VITASDK}/share/vita.toolchain.cmake" CACHE PATH "toolchain file")
  else()
    message(FATAL_ERROR "Please define VITASDK to point to your SDK path!")
  endif()
endif()

project(NovaVita C CXX)
include("${VITASDK}/share/vita.cmake" REQUIRED)

set(VITA_APP_NAME "NovaVita")
set(VITA_TITLEID  "NOVAVITA1")
set(VITA_VERSION  "01.00")

set(CMAKE_C_FLAGS "${CMAKE_C_FLAGS} -O2 -Wall -Wno-unused-function")
set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -O2 -std=gnu++17 -fno-rtti -Wall -Wno-unused-function")

add_executable(${PROJECT_NAME}
  src/main.cpp
  src/config.cpp
  src/font_cache.cpp
  src/net.cpp
  src/osk.cpp
  src/ui.cpp
  src/mod_read.cpp
  src/mod_games.cpp
  src/mod_media.cpp
  src/mod_desk.cpp
  src/third_party_impl.c
  third_party/cJSON.c
  third_party/miniz.c
)

target_include_directories(${PROJECT_NAME} PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/src
  ${CMAKE_CURRENT_SOURCE_DIR}/third_party
  $ENV{VITASDK}/arm-vita-eabi/include/freetype2
)

target_link_options(${PROJECT_NAME} PRIVATE
  -Wl,-u,pthread_create
  -Wl,-u,pthread_cancel
  -Wl,-u,pthread_key_create
  -Wl,-u,pthread_init
)

target_link_libraries(${PROJECT_NAME}
  vita2d
  curl
  ssl
  crypto
  zstd
  freetype
  bz2
  harfbuzz
  png
  jpeg
  z
  m
  pthread
  SceDisplay_stub
  SceGxm_stub
  SceSysmodule_stub
  SceCtrl_stub
  SceTouch_stub
  ScePower_stub
  SceAudio_stub
  SceAvPlayer_stub
  SceCommonDialog_stub
  SceIme_stub
  SceNet_stub
  SceNetCtl_stub
  SceHttp_stub
  SceSsl_stub
  SceRtc_stub
  SceIofilemgr_stub
  SceAppMgr_stub
  ScePgf_stub
  ScePvf_stub
  SceLibKernel_stub
)

vita_create_self(eboot.bin ${PROJECT_NAME} UNSAFE)

vita_create_vpk(${PROJECT_NAME}.vpk ${VITA_TITLEID} eboot.bin
  VERSION ${VITA_VERSION}
  NAME ${VITA_APP_NAME}
  FILE sce_sys/icon0.png sce_sys/icon0.png
  FILE sce_sys/livearea/contents/bg.png sce_sys/livearea/contents/bg.png
  FILE sce_sys/livearea/contents/startup.png sce_sys/livearea/contents/startup.png
  FILE sce_sys/livearea/contents/template.xml sce_sys/livearea/contents/template.xml
  FILE assets/font.ttf assets/font.ttf
)
