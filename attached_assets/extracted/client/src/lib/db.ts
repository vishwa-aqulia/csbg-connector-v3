import { openDB, DBSchema } from 'idb';

interface DataWorkbenchDB extends DBSchema {
  tables: {
    key: string;
    value: {
      name: string;
      data: any[];
      columns: string[];
    };
  };
}

const DB_NAME = 'data-workbench-db';
const STORE_NAME = 'tables';

export const dbService = {
  async init() {
    return openDB<DataWorkbenchDB>(DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'name' });
        }
      },
    });
  },

  async saveTables(tables: any[]) {
    const db = await this.init();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    // Clear old data first to avoid stale state or duplicates
    await tx.store.clear(); 
    
    // Batch add
    for (const table of tables) {
      await tx.store.put(table);
    }
    await tx.done;
  },

  async getTables() {
    const db = await this.init();
    return db.getAll(STORE_NAME);
  },

  async clearTables() {
    const db = await this.init();
    await db.clear(STORE_NAME);
  }
};