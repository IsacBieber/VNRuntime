#pragma once

// The only public ABI of the optional TJS2 adapter. 0 denotes a successful call.
int vn_rules_count();
const char* vn_rule_name(int index);
int vn_rule_result(int index, int input, int* result);
int vn_rules_audit();
