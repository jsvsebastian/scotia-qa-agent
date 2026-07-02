class SheetProvider {
  constructor(name) {
    if (new.target === SheetProvider) {
      throw new Error('SheetProvider is abstract and cannot be instantiated directly.');
    }
    this.name = name;
  }

  async appendRow(_record) {
    throw new Error(`${this.name}: appendRow() not implemented.`);
  }
}

export { SheetProvider };
