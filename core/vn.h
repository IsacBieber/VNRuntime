#pragma once
// C ABI, little endian. Each caller owns a separate, 8-byte aligned session buffer.
// Program bytes must remain alive and immutable until the session is discarded.
// All methods are synchronous. Status methods return 0 on success. No I/O or global session.
#ifdef __cplusplus
extern "C" {
#endif
unsigned vn_size(void);
unsigned vn_save_size(void);
unsigned vn_open(void* session, const void* bytes, unsigned length);
unsigned vn_event(void* session, unsigned action, int value, unsigned token);
unsigned vn_view(const void* session, unsigned* out, unsigned words);
unsigned vn_history(const void* session, unsigned* out, unsigned words);
unsigned vn_save(const void* session, void* out, unsigned bytes);
unsigned vn_validate_save(const void* session, const void* snapshot, unsigned bytes);
unsigned vn_restore(void* session, const void* snapshot, unsigned bytes);
unsigned vn_error_pc(const void* session);
#ifdef __cplusplus
}
#endif
