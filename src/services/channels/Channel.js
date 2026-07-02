class Channel {
  constructor(name) {
    if (new.target === Channel) {
      throw new Error('Channel is abstract and cannot be instantiated directly.');
    }
    this.name = name;
  }

  async deliver(_payload) {
    throw new Error(`${this.name}: deliver() not implemented.`);
  }
}

export { Channel };
