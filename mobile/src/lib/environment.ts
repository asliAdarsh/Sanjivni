import Constants, { ExecutionEnvironment } from "expo-constants";

/** True inside the Expo Go sandbox: no custom native modules (MapLibre, background tasks). */
export const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
