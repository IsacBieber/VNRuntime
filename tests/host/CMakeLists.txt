cmake_minimum_required(VERSION 3.16)
project(VNHostChecks LANGUAGES CXX)

include("${CMAKE_CURRENT_LIST_DIR}/../../core/pixels.cmake")
find_package(Threads REQUIRED)
enable_testing()

foreach(test IN ITEMS native_surface native_media native_graphics native_dispatch present read_window png_body png_edges damage slide stripes image_input buffer_age image_ranges texture_damage tone)
    add_executable(${test} "../${test}.cpp")
    target_link_libraries(${test} PRIVATE VNRuntime::host Threads::Threads)
    # Tests rely on executable assertions, including in optimized builds.
    if(MSVC)
        target_compile_options(${test} PRIVATE /UNDEBUG /utf-8)
    else()
        target_compile_options(${test} PRIVATE -UNDEBUG)
    endif()
    add_test(NAME ${test} COMMAND ${test})
endforeach()

add_executable(png_edges_scalar "../png_edges.cpp")
target_link_libraries(png_edges_scalar PRIVATE VNRuntime::host)
target_compile_definitions(png_edges_scalar PRIVATE VNR_PNG_SCALAR)
add_test(NAME png_edges_scalar COMMAND png_edges_scalar)

target_link_libraries(native_dispatch PRIVATE VNRuntime::pixels)
if(NOT TARGET vnpixels_wide)
    target_compile_definitions(native_dispatch PRIVATE VNR_EXPECT_NARROW)
endif()
