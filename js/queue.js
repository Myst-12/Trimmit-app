// Play order over a playlist's clip ids. Pure logic, no DOM or audio.
export const shuffled = (ids, first, rand = Math.random) => {
  const a = ids.filter((id) => id !== first);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return ids.includes(first) ? [first, ...a] : a;
};

export class Queue {
  playlistId = null;
  order = [];
  current = null;

  start(playlistId, ids, current, shuffle) {
    this.playlistId = playlistId;
    this.order = shuffle ? shuffled(ids, current) : [...ids];
    this.current = current ?? this.order[0] ?? null;
    return this.current;
  }

  setShuffle(ids, on) {
    this.order = on ? shuffled(ids, this.current) : [...ids];
  }

  // The playlist changed (reorder, add, remove) while it plays.
  sync(ids, shuffle) {
    if (!shuffle) this.order = [...ids];
    else this.order = [...this.order.filter((id) => ids.includes(id)), ...ids.filter((id) => !this.order.includes(id))];
  }

  // auto: the part finished by itself, as opposed to pressing Next.
  next({ repeat, shuffle, auto = false }) {
    if (!this.order.length) return null;
    if (auto && repeat === 'one') return this.current;
    const i = this.order.indexOf(this.current) + 1;
    if (i < this.order.length) return (this.current = this.order[i]);
    if (repeat === 'off') return null;
    if (shuffle && this.order.length > 1) {
      const last = this.current;
      this.order = shuffled(this.order);
      if (this.order[0] === last) this.order.push(this.order.shift());
    }
    return (this.current = this.order[0]);
  }

  prev({ repeat }) {
    if (!this.order.length) return null;
    const i = this.order.indexOf(this.current) - 1;
    if (i >= 0) return (this.current = this.order[i]);
    return (this.current = repeat === 'all' ? this.order.at(-1) : this.order[0]);
  }
}
