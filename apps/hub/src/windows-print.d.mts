export declare const WINDOWS_RAW_PRINT_PS: string;
export declare class WindowsPrinters {
  static get supported(): boolean;
  warm(): void;
  list(timeoutMs?: number): Promise<string[]>;
  print(name: string, bytes: Uint8Array, timeoutMs?: number): Promise<void>;
  stop(): void;
}
