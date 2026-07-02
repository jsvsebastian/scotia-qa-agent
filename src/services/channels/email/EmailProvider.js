class EmailProvider {
  constructor(name) {
    if (new.target === EmailProvider) {
      throw new Error('EmailProvider is abstract and cannot be instantiated directly.');
    }
    this.name = name;
  }

  async send(_envelope) {
    throw new Error(`${this.name}: send() not implemented.`);
  }
}

export { EmailProvider };
