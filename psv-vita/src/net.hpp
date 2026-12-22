#pragma once
#include <atomic>
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

struct HttpResponse {
    long status = 0;
    std::string body;
    std::string set_cookie;
    std::string header_slices;
    std::string error;
    bool ok() const { return status >= 200 && status < 300; }
};

void net_init();
void net_shutdown();

std::string net_base_url();
void net_set_base_url(const std::string& url);
bool net_is_wan();
void net_clear_cookie();
bool net_probe_and_connect(std::string& out_msg);

std::string url_encode(const std::string& s);

HttpResponse http_get(const std::string& path_or_url, int timeout_sec = 15,
                      std::atomic<bool>* cancel_flag = nullptr);
HttpResponse http_post_json(const std::string& path, const std::string& json_body, int timeout_sec = 20,
                            std::atomic<bool>* cancel_flag = nullptr);
HttpResponse http_post_raw_file(const std::string& path, const std::string& local_file,
                                std::function<void(long long, long long)> progress = nullptr,
                                int timeout_sec = 300);
bool http_download_file(const std::string& path_or_url, const std::string& dst_path,
                        std::function<void(long long, long long)> progress = nullptr,
                        std::string* out_err = nullptr,
                        int timeout_sec = 600,
                        std::atomic<bool>* cancel_flag = nullptr,
                        long* out_http_status = nullptr);

// Lightweight login helper (persists cookie to app_config on success)
bool net_login(const std::string& password, std::string& out_err);

// Background task helper (runs off UI thread; UI polls finished callbacks safely)
void async_run(std::function<void()> work);
void async_run_on_main(std::function<void()> fn);
void async_drain_main();
