import Constants, { ExecutionEnvironment } from "expo-constants";

/** True inside the Expo Go sandbox: background location/geofencing tasks do not run. */
export const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
