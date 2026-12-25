# Standalone SDK entry point. No tools, example applications or JNI required.
include("${CMAKE_CURRENT_LIST_DIR}/host.cmake")
if(NOT TARGET VNRuntime::core)
    add_library(vncore STATIC "${CMAKE_CURRENT_LIST_DIR}/vn.cpp")
    add_library(VNRuntime::core ALIAS vncore)
    target_include_directories(vncore PUBLIC "${CMAKE_CURRENT_LIST_DIR}")
    target_compile_features(vncore PUBLIC cxx_std_17)
    set_target_properties(vncore PROPERTIES POSITION_INDEPENDENT_CODE ON)
endif()
