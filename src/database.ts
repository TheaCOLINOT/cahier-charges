import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Config, JsonDB } from "node-json-db";
import type { Order, Product, User } from "./types.js";

export type DatabaseState = {
  users: User[];
  products: Product[];
  orders: Order[];
  shippedAt: Record<string, string>;
};

const initialState: DatabaseState = {
  users: [
    { id: 1, name: "Camille Durand", username: "camille", email: "camille@example.com" },
    { id: 2, name: "Noah Martin", username: "noah", email: "noah@example.com" }
  ],
  products: [
    { id: 1, name: "Clavier mécanique", stock: 12 },
    { id: 2, name: "Souris sans fil", stock: 8 },
    { id: 3, name: "Casque audio", stock: 5 }
  ],
  orders: [],
  shippedAt: {}
};

export class JsonDatabase {
  private readonly db: JsonDB;
  private serial: Promise<void> = Promise.resolve();

  private constructor(filename: string) {
    this.db = new JsonDB(new Config(filename, true, true));
  }

  static async open(): Promise<JsonDatabase> {
    const dataDirectory = path.resolve(process.env.DATA_DIR ?? "data");
    await mkdir(dataDirectory, { recursive: true });

    const database = new JsonDatabase(path.join(dataDirectory, "store.json"));
    if (!(await database.db.exists("/store"))) {
      await database.db.push("/store", initialState);
    }

    return database;
  }

  async read<T>(operation: (state: DatabaseState) => T | Promise<T>): Promise<T> {
    return this.withLock(async () => {
      const state = await this.db.getObject<DatabaseState>("/store");
      return operation(state);
    });
  }

  async update<T>(operation: (state: DatabaseState) => T | Promise<T>): Promise<T> {
    return this.withLock(async () => {
      const current = await this.db.getObject<DatabaseState>("/store");
      const state = structuredClone(current);
      const result = await operation(state);
      await this.db.push("/store", state);
      return result;
    });
  }

  private async withLock<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.serial;
    let release: () => void = () => undefined;
    this.serial = new Promise<void>((resolve) => {
      release = resolve;
    });

    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }
}
