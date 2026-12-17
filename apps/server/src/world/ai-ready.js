// Only known active actors and explicit wake-ups enter these FIFO queues.
// The ordinary cursor still polls sleeping actors for direct script writes.
// Link the scheduler's private order entries, never the serialized AI state.
// This avoids allocating a new queue node for every active actor each pulse.
export class AIReady {
  constructor() {
    this.urgent = { first: null, last: null, size: 0 };
    this.near = { first: null, last: null, size: 0 };
    this.streak = 0;
  }

  schedule(entry, urgent) {
    if (entry.queue) {
      if (!urgent || entry.queue === this.urgent) return;
      this.remove(entry);
    }
    const queue = urgent ? this.urgent : this.near;
    entry.queue = queue;
    entry.prev = queue.last;
    if (queue.last) queue.last.next = entry;
    else queue.first = entry;
    queue.last = entry;
    queue.size++;
  }

  remove(entry) {
    const { queue, prev, next } = entry;
    if (!queue) return;
    if (prev) prev.next = next;
    else queue.first = next;
    if (next) next.prev = prev;
    else queue.last = prev;
    queue.size--;
    entry.queue = entry.prev = entry.next = null;
  }

  served(entry) {
    // Charge a turn only once the wall-clock budget admits the actor.
    // Charging a peek at the deadline can starve the same lane every pulse.
    this.streak = entry.queue === this.urgent ? Math.min(3, this.streak + 1) : 0;
  }

  begin() {
    // Cap reads at the original lengths. A tick may wake, remove or rebind
    // another actor. The pulse stamp in AIScheduler prevents repeat work.
    this.highLeft = this.urgent.size;
    this.lowLeft = this.near.size;
  }

  next(pulse) {
    // Served entries rejoin at the tail. Once one reaches the front,
    // everything present in this queue at pulse start has had a turn.
    if (!this.urgent.first || this.urgent.first.pulse === pulse) this.highLeft = 0;
    if (!this.near.first || this.near.first.pulse === pulse) this.lowLeft = 0;
    if (this.highLeft && (!this.lowLeft || this.streak < 3)) {
      this.highLeft--;
      return this.urgent.first;
    }
    if (this.lowLeft) {
      this.lowLeft--;
      return this.near.first;
    }
    return null;
  }
}
