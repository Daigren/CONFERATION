// Демонстрационные данные теперь инициализируются на сервере при запуске.
import { initStore } from './db';

export const ensureSeed = initStore;
