// Fixed-capacity FIFO that overwrites the oldest item when full. Not thread-safe;
// the firmware wraps it with a mutex.
#pragma once

#include <stddef.h>
#include <stdint.h>

template <typename T, size_t N>
class RingBuffer {
 public:
  // Returns false when the oldest item had to be dropped.
  bool push(const T& item) {
    bool dropped = false;
    if (count_ == N) {
      head_ = (head_ + 1) % N;
      --count_;
      ++dropped_;
      dropped = true;
    }
    items_[(head_ + count_) % N] = item;
    ++count_;
    return !dropped;
  }
  const T* front() const { return count_ ? &items_[head_] : nullptr; }
  bool pop() {
    if (!count_) return false;
    head_ = (head_ + 1) % N;
    --count_;
    return true;
  }
  size_t size() const { return count_; }
  bool empty() const { return count_ == 0; }
  static constexpr size_t capacity() { return N; }
  uint32_t dropped() const { return dropped_; }

 private:
  T items_[N];
  size_t head_ = 0;
  size_t count_ = 0;
  uint32_t dropped_ = 0;
};
