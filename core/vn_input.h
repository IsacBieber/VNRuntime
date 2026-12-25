#pragma once
// Coordinates and thresholds are in the host's own units (CSS or scene pixels).
// The owner checks contact identity, page token and cancellation before resolving.
namespace vninput {
enum class Action : int { Ignore=0, Tap=1, History=2 };
struct Policy {
    double slop, distance, slope;
    bool inclusive;
    Action resolve(double up, double peakX, double peakY) const {
        if (!(peakX >= 0 && peakY >= 0 && up <= peakY && -up <= peakY))
            return Action::Ignore;
        const bool swipe = inclusive ? up >= distance && up >= slope * peakX
                                     : up > distance && up > slope * peakX;
        if (swipe) return Action::History;
        const bool tap = inclusive ? peakX <= slop && peakY <= slop
                                   : peakX < slop && peakY < slop;
        return tap ? Action::Tap : Action::Ignore;
    }
};
constexpr Policy scene{32,74,1.5,true};
constexpr Policy css{15,42,1.25,false};
} // namespace vninput
