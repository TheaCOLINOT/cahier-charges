import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Config, JsonDB } from "node-json-db";
const initialState = {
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
    db;
    serial = Promise.resolve();
    constructor(filename) {
        this.db = new JsonDB(new Config(filename, true, true));
    }
    static async open() {
        const dataDirectory = path.resolve(process.env.DATA_DIR ?? "data");
        await mkdir(dataDirectory, { recursive: true });
        const database = new JsonDatabase(path.join(dataDirectory, "store.json"));
        if (!(await database.db.exists("/store"))) {
            await database.db.push("/store", initialState);
        }
        return database;
    }
    async read(operation) {
        return this.withLock(async () => {
            const state = await this.db.getObject("/store");
            return operation(state);
        });
    }
    async update(operation) {
        return this.withLock(async () => {
            const current = await this.db.getObject("/store");
            const state = structuredClone(current);
            const result = await operation(state);
            await this.db.push("/store", state);
            return result;
        });
    }
    async withLock(operation) {
        const previous = this.serial;
        let release = () => undefined;
        this.serial = new Promise((resolve) => {
            release = resolve;
        });
        await previous;
        try {
            return await operation();
        }
        finally {
            release();
        }
    }
}
