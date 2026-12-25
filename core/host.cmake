# Include this file from a native host without configuring the script VM.
if(NOT TARGET VNRuntime::host)
    add_library(vnruntime_host INTERFACE)
    add_library(VNRuntime::host ALIAS vnruntime_host)
    target_include_directories(vnruntime_host INTERFACE "${CMAKE_CURRENT_LIST_DIR}")
    target_compile_features(vnruntime_host INTERFACE cxx_std_17)
endif()
