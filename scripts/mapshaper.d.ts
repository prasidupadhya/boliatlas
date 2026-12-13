declare module "mapshaper" {
  const mapshaper: {
    applyCommands(
      command: string,
      input?: Record<string, Buffer | string>,
    ): Promise<Record<string, Buffer>>;
  };
  export default mapshaper;
}
