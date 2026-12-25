#include <cstdlib>
#include <iostream>
#include <string>
#include "rules.h"
int main() {
    if (vn_rules_audit() != 0)
        return 1;
    int x;
    if (vn_rule_result(-1, 0, &x) == 0 || vn_rule_result(vn_rules_count(), 0, &x) == 0)
        return 2;
    std::string name;
    int arg;
    while (std::cin >> name >> arg) {
        int id = 0;
        while (id < vn_rules_count() && vn_rule_name(id) != name)
            ++id;
        const int status = vn_rule_result(id, arg, &x);
        if (status)
            std::cout << "ERROR " << status << '\n';
        else
            std::cout << x << '\n';
    }
}
