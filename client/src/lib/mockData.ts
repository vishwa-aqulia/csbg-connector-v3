import { CheckCircle2, XCircle, AlertCircle, RefreshCw } from "lucide-react";

export interface SyncLog {
  id: string;
  source: "Commusoft - Customers" | "Commusoft - Jobs" | "Commusoft - Invoices" | "Commusoft - Estimates";
  destination: "BigQuery";
  timestamp: string;
  status: "success" | "failed" | "running";
  records: number;
  message?: string;
}

export interface ConnectionStatus {
  id: string;
  name: string;
  type: "source" | "destination";
  status: "connected" | "disconnected" | "error";
  lastSync: string;
  icon: string;
}

export const logs: SyncLog[] = [
  { id: "log-1", source: "Commusoft - Invoices", destination: "BigQuery", timestamp: "2023-10-27T10:30:00Z", status: "success", records: 45 },
  { id: "log-2", source: "Commusoft - Jobs", destination: "BigQuery", timestamp: "2023-10-27T10:25:00Z", status: "success", records: 12 },
  { id: "log-3", source: "Commusoft - Customers", destination: "BigQuery", timestamp: "2023-10-27T09:30:00Z", status: "failed", records: 0, message: "Schema Mismatch Error" },
  { id: "log-4", source: "Commusoft - Estimates", destination: "BigQuery", timestamp: "2023-10-27T09:25:00Z", status: "success", records: 8 },
  { id: "log-5", source: "Commusoft - Jobs", destination: "BigQuery", timestamp: "2023-10-27T08:30:00Z", status: "success", records: 24 },
];

export const connections: ConnectionStatus[] = [
  { id: "conn-1", name: "Commusoft CRM", type: "source", status: "connected", lastSync: "10 mins ago", icon: "database" },
  { id: "conn-3", name: "Google BigQuery", type: "destination", status: "connected", lastSync: "Live", icon: "cloud" },
];

export const chartData = [
  { time: "06:00", jobs: 12, invoices: 5, customers: 2 },
  { time: "07:00", jobs: 18, invoices: 8, customers: 5 },
  { time: "08:00", jobs: 45, invoices: 12, customers: 15 },
  { time: "09:00", jobs: 38, invoices: 25, customers: 10 },
  { time: "10:00", jobs: 55, invoices: 30, customers: 22 },
  { time: "11:00", jobs: 48, invoices: 45, customers: 18 },
  { time: "12:00", jobs: 62, invoices: 35, customers: 25 },
];
