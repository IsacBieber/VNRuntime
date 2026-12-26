// Standalone synthetic PNG row regression; C++17, no files or media required.
// Build with the directory containing vn_png.h on the include search path.
// Repeat with -DVNR_PNG_SCALAR to check the scalar implementation separately.
#include "vn_png.h"
#include <array>
#include <cstdio>
#include <cstdlib>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
using Byte = unsigned char;
using Bytes = std::vector<Byte>;

struct Counts {
    std::size_t fixtures = 0, restores = 0, conversions = 0, aliases = 0;
    std::size_t guards = 0, immutable = 0, bytes = 0;
    std::size_t averageEven = 0, averageOdd = 0;
    std::size_t paethEqual = 0, paethUnequal = 0;
    std::size_t paethLeft = 0, paethUp = 0, paethUpperLeft = 0;
    std::size_t leftTie = 0, upTie = 0;
    std::size_t zero64Equal = 0, zero64Unequal = 0, zero64NonzeroTail = 0;
} counts;

[[noreturn]] void fail(const std::string& context) {
    throw std::runtime_error(context);
}

// Textbook distance formulation, independent of the candidate's min/max form.
int predictor(int left, int up, int upperLeft) {
    const int p = left + up - upperLeft;
    const int dl = std::abs(p - left);
    const int du = std::abs(p - up);
    const int dc = std::abs(p - upperLeft);
    if (dl <= du && dl <= dc) return left;
    if (du <= dc) return up;
    return upperLeft;
}

int prediction(unsigned filter, int left, int up, int upperLeft) {
    switch (filter) {
    case 0: return 0;
    case 1: return left;
    case 2: return up;
    case 3: return (left + up) / 2;
    case 4: return predictor(left, up, upperLeft);
    default: fail("invalid fixture filter");
    }
}

struct Fixture {
    std::string name;
    unsigned bpp, filter;
    bool hasPrev;
    Bytes residual, prev;
};

Bytes scalar(const Fixture& f) {
    Bytes out(f.residual.size());
    for (std::size_t i = 0; i < out.size(); ++i) {
        const int left = i >= f.bpp ? out[i - f.bpp] : 0;
        const int up = f.hasPrev ? f.prev[i] : 0;
        const int ul = f.hasPrev && i >= f.bpp ? f.prev[i - f.bpp] : 0;
        if (f.filter == 3) {
            if ((left + up) % 2) ++counts.averageOdd;
            else ++counts.averageEven;
        }
        if (f.filter == 4) {
            if (left == ul) ++counts.paethEqual;
            else ++counts.paethUnequal;
            const int p = left + up - ul;
            const int dl = std::abs(p-left), du = std::abs(p-up), dc = std::abs(p-ul);
            if (dl <= du && dl <= dc) {
                ++counts.paethLeft;
                if ((dl == dc && left != ul) || (dl == du && left != up)) ++counts.leftTie;
            } else if (du <= dc) {
                ++counts.paethUp;
                if (du == dc && up != ul) ++counts.upTie;
            } else ++counts.paethUpperLeft;
        }
        out[i] = Byte((unsigned(f.residual[i]) + prediction(f.filter, left, up, ul)) % 256);
    }
    // Count actual shortcut preconditions, including tails after complete blocks.
    if (f.bpp == 4 && f.filter == 4 && f.hasPrev) {
        for (std::size_t i = 0; i + 64 <= out.size(); i += 64) {
            bool zero = true, equal = true, tail = false;
            for (std::size_t j = i; j < i+64; ++j) zero &= f.residual[j] == 0;
            if (i) for (unsigned c = 0; c < 4; ++c) equal &= out[i-4+c] == f.prev[i-4+c];
            for (std::size_t j = i+64; j < out.size(); ++j) tail |= f.residual[j] != 0;
            if (zero) {
                if (equal) ++counts.zero64Equal;
                else ++counts.zero64Unequal;
                if (tail) ++counts.zero64NonzeroTail;
            }
        }
    }
    return out;
}

Bytes outputReference(const Bytes& raw, unsigned bpp, bool blueFirst) {
    Bytes out(raw.size() / bpp * 4);
    for (std::size_t x = 0; x < raw.size() / bpp; ++x) {
        out[4*x] = raw[bpp*x + (blueFirst ? 2 : 0)];
        out[4*x+1] = raw[bpp*x+1];
        out[4*x+2] = raw[bpp*x + (blueFirst ? 0 : 2)];
        out[4*x+3] = bpp == 4 ? raw[bpp*x+3] : 255;
    }
    return out;
}

// Align the logical start explicitly; allocator alignment is not assumed.
// Every byte outside the logical range is checked against its original value.
struct Guarded {
    Bytes storage, before;
    std::size_t start, size;
    Guarded(const Bytes& payload, unsigned offset) : storage(payload.size()+160), size(payload.size()) {
        for (std::size_t i = 0; i < storage.size(); ++i) storage[i] = Byte(0xa5u ^ (i*37u));
        const auto address = reinterpret_cast<std::uintptr_t>(storage.data());
        start = 32 + ((32 - ((address+32) & 31u)) & 31u) + offset;
        std::copy(payload.begin(), payload.end(), storage.begin()+start);
        before = storage;
        if ((reinterpret_cast<std::uintptr_t>(data()) & 31u) != offset) fail("alignment setup");
    }
    Byte* data() { return storage.data()+start; }
    void guards(const std::string& label) const {
        for (std::size_t i = 0; i < storage.size(); ++i)
            if ((i < start || i >= start+size) && storage[i] != before[i])
                fail(label + ": guard changed at " + std::to_string(i));
        ++counts.guards;
    }
    void unchanged(const std::string& label) const {
        if (storage != before) fail(label + ": read-only buffer changed");
        ++counts.immutable;
    }
    void equals(const Bytes& expected, const std::string& label) const {
        if (expected.size() != size) fail(label + ": size mismatch");
        for (std::size_t i = 0; i < size; ++i)
            if (storage[start+i] != expected[i])
                fail(label + ": byte " + std::to_string(i) + " expected " +
                     std::to_string(expected[i]) + " actual " + std::to_string(storage[start+i]));
        counts.bytes += size;
    }
};

template<unsigned Bpp> void run(const Fixture& f) {
    const auto expected = scalar(f);
    ++counts.fixtures;
    for (unsigned offset = 0; offset < 32; ++offset) {
        const auto label = f.name + "/bpp=" + std::to_string(Bpp) + "/offset=" + std::to_string(offset);
        Guarded row(f.residual, offset), prev(f.prev, (offset*7+3)%32);
        vnr::png::restore<Bpp>(row.data(), f.hasPrev ? prev.data() : nullptr, expected.size(), f.filter);
        row.equals(expected, label+"/restore");
        row.guards(label+"/restore");
        prev.unchanged(label+"/previous");
        ++counts.restores;
        const auto restoredStorage = row.storage;
        for (bool blue : {false, true}) {
            const auto converted = outputReference(expected, Bpp, blue);
            Guarded dest(Bytes(converted.size(), 0x6d), (offset*13+(blue ? 11 : 0))%32);
            const unsigned width = unsigned(expected.size()/Bpp);
            if (blue) vnr::png::convert<Bpp, true>(row.data(), dest.data(), width);
            else vnr::png::convert<Bpp, false>(row.data(), dest.data(), width);
            dest.equals(converted, label+(blue ? "/BGRA" : "/RGBA"));
            dest.guards(label+"/convert");
            if (row.storage != restoredStorage) fail(label+": conversion changed source");
            ++counts.immutable;
            ++counts.conversions;
            // Only the RGBA memcpy/no-op path explicitly supports aliasing.
            // Blue-first conversion is tested with separate source/destination.
            if constexpr (Bpp == 4) { if (!blue) {
                Guarded alias(expected, offset);
                vnr::png::convert<4, false>(alias.data(), alias.data(), width);
                alias.equals(converted, label+"/alias");
                alias.guards(label+"/alias");
                ++counts.aliases;
            } }
        }
    }
}

void run(const Fixture& f) {
    if (f.bpp == 3) run<3>(f);
    else run<4>(f);
}

Byte sample(std::size_t i, unsigned salt) {
    std::uint32_t x = std::uint32_t(i) + salt*0x9e3779b9u;
    x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15;
    return Byte(x ^ (x >> 8));
}

Fixture fixture(const std::string& name, unsigned bpp, unsigned width, unsigned filter, bool prev) {
    Fixture f{name, bpp, filter, prev, Bytes(bpp*width), Bytes(bpp*width)};
    for (std::size_t i = 0; i < f.prev.size(); ++i) f.prev[i] = sample(i, 19);
    return f;
}

void encode(Fixture& f, const Bytes& raw) {
    for (std::size_t i = 0; i < raw.size(); ++i) {
        const int a = i >= f.bpp ? raw[i-f.bpp] : 0;
        const int b = f.hasPrev ? f.prev[i] : 0;
        const int c = f.hasPrev && i >= f.bpp ? f.prev[i-f.bpp] : 0;
        f.residual[i] = Byte((int(raw[i]) - prediction(f.filter,a,b,c) + 256) % 256);
    }
}

void matrix() {
    // Sizes on both sides of 16/64-byte SIMD and RGB final-pixel boundaries.
    for (unsigned bpp : {3u,4u}) for (bool prev : {false,true})
        for (unsigned filter = 0; filter <= 4; ++filter)
            for (unsigned width : {1u,2u,3u,4u,5u,7u,8u,15u,16u,17u,21u,22u,31u,32u,33u,43u,48u,49u,64u,65u,86u}) {
                for (unsigned pattern = 0; pattern < 3; ++pattern) {
                    auto f = fixture("matrix/pattern="+std::to_string(pattern)+"/w="+std::to_string(width)+
                                     "/filter="+std::to_string(filter)+"/prev="+std::to_string(prev), bpp,width,filter,prev);
                    for (std::size_t i = 0; i < f.residual.size(); ++i)
                        f.residual[i] = pattern == 0 ? sample(i,7) : pattern == 1 ? Byte(255) : Byte(0);
                    run(f);
                }
            }
}

void subPrefixes() {
    // Single impulses in each channel around SIMD group and carry boundaries.
    for (unsigned bpp : {3u,4u}) for (bool prev : {false,true}) {
        auto f = fixture("sub-prefix",bpp,49,1,prev);
        for (std::size_t at : {0u,1u,2u,3u,11u,12u,15u,16u,17u,31u,32u,63u,64u,127u,128u}) {
            std::fill(f.residual.begin(),f.residual.end(),0);
            f.residual[at] = 253;
            f.name = "sub-prefix/at="+std::to_string(at)+"/prev="+std::to_string(prev);
            run(f);
        }
    }
}

void averagesAndPaeth() {
    constexpr std::array<int,7> values{{0,1,2,127,128,254,255}};
    for (unsigned bpp : {3u,4u}) for (bool prev : {false,true}) {
        for (int a : values) for (int b : values) {
            auto f = fixture("average/a="+std::to_string(a)+"/b="+std::to_string(b)+
                             "/prev="+std::to_string(prev),bpp,5,3,prev);
            Bytes raw(f.residual.size());
            for (std::size_t i = 0; i < raw.size(); ++i) {
                raw[i] = i < bpp ? Byte(a) : sample(i,5);
                f.prev[i] = i >= bpp && i < 2*bpp ? Byte(b) : sample(i,9);
            }
            encode(f,raw); run(f);
        }
        const std::array<std::array<int,3>,13> triples{{
            {{0,0,0}}, {{255,255,255}}, {{5,201,5}}, {{250,1,250}},
            {{0,3,2}}, {{3,0,2}}, {{0,255,128}}, {{255,0,127}},
            {{10,20,0}}, {{10,20,30}}, {{10,20,15}}, {{255,255,0}}, {{0,0,255}}
        }};
        for (const auto& t : triples) {
            auto f = fixture("paeth/a="+std::to_string(t[0])+"/b="+std::to_string(t[1])+"/c="+
                             std::to_string(t[2])+"/prev="+std::to_string(prev),bpp,33,4,prev);
            Bytes raw(f.residual.size());
            for (std::size_t i = 0; i < raw.size(); ++i) {
                raw[i] = i < bpp ? Byte(t[0]) : sample(i,11);
                if (i < bpp) f.prev[i] = Byte(t[2]);
                else if (i < 2*bpp) f.prev[i] = Byte(t[1]);
            }
            encode(f,raw); run(f);
        }
    }
}

void zeroBlocks() {
    for (unsigned bpp : {3u,4u}) for (bool prev : {false,true})
        for (unsigned width : {16u,17u,32u,33u,48u,49u,64u,65u}) {
            auto f = fixture("zero-block/w="+std::to_string(width)+"/prev="+std::to_string(prev),bpp,width,4,prev);
            run(f);
            f.name += "/nonzero-tail";
            f.residual.back() = 173;
            run(f);
            // Equality must be checked again at subsequent 64-byte boundaries.
            for (std::size_t boundary = 64; boundary+64 <= f.residual.size(); boundary += 64) {
                for (unsigned channel = 0; channel < 4; ++channel) {
                    std::fill(f.residual.begin(),f.residual.end(),0);
                    f.residual[boundary-4+channel] = 1;
                    f.name = "zero-block/unequal-at="+std::to_string(boundary)+"/channel="+
                             std::to_string(channel)+"/prev="+std::to_string(prev);
                    run(f);
                }
            }
        }
    // A nonzero residual at ANY of the 64 positions must reject the shortcut.
    for (bool prev : {false,true}) for (std::size_t block : {0u,64u,128u})
        for (std::size_t lane = 0; lane < 64; ++lane) {
            auto f = fixture("block-reject/at="+std::to_string(block+lane)+"/prev="+
                             std::to_string(prev),4,49,4,prev);
            f.residual[block+lane] = Byte(1+lane);
            f.residual.back() = 239;
            run(f);
        }
}

void emptyConversions() {
    for (unsigned offset = 0; offset < 32; ++offset) {
        Guarded src({},offset), dest({},(offset*5+1)%32);
        vnr::png::convert<3,false>(src.data(),dest.data(),0);
        vnr::png::convert<3,true>(src.data(),dest.data(),0);
        vnr::png::convert<4,false>(src.data(),dest.data(),0);
        vnr::png::convert<4,true>(src.data(),dest.data(),0);
        src.unchanged("empty source"); dest.unchanged("empty destination");
        counts.conversions += 4;
    }
}
} // namespace

int main() {
    try {
        matrix(); subPrefixes(); averagesAndPaeth(); zeroBlocks(); emptyConversions();
        if (!(counts.averageEven && counts.averageOdd && counts.paethEqual && counts.paethUnequal &&
              counts.paethLeft && counts.paethUp && counts.paethUpperLeft && counts.leftTie && counts.upTie &&
              counts.zero64Equal && counts.zero64Unequal && counts.zero64NonzeroTail)) fail("coverage missing");
#ifdef VNR_PNG_SCALAR
        const char* mode = "scalar";
#else
        const char* mode = "default";
#endif
        std::printf("{\"status\":\"passed\",\"mode\":\"%s\",\"fixtures\":%zu,\"restores\":%zu,"
                    "\"conversions\":%zu,\"in_place_rgba_conversions\":%zu,\"guard_checks\":%zu,"
                    "\"immutable_checks\":%zu,\"compared_bytes\":%zu,\"alignment_offsets\":32,"
                    "\"average_even\":%zu,\"average_odd\":%zu,\"paeth_equal\":%zu,\"paeth_unequal\":%zu,"
                    "\"paeth_left\":%zu,\"paeth_up\":%zu,\"paeth_upper_left\":%zu,"
                    "\"paeth_left_tie\":%zu,\"paeth_up_tie\":%zu,\"zero64_equal\":%zu,"
                    "\"zero64_unequal\":%zu,\"zero64_nonzero_tail\":%zu}\n",
                    mode,counts.fixtures,counts.restores,counts.conversions,counts.aliases,counts.guards,
                    counts.immutable,counts.bytes,counts.averageEven,counts.averageOdd,counts.paethEqual,
                    counts.paethUnequal,counts.paethLeft,counts.paethUp,counts.paethUpperLeft,counts.leftTie,
                    counts.upTie,counts.zero64Equal,counts.zero64Unequal,counts.zero64NonzeroTail);
        return 0;
    } catch (const std::exception& e) {
        std::fprintf(stderr,"FAIL: %s\n",e.what());
        return 1;
    }
}
