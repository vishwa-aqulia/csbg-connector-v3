import { BigQuery } from "@google-cloud/bigquery";

export interface BigQueryClientOptions {
  projectId: string;
}

function getServiceAccountFromEnv(): any | null {
  const raw =
    process.env.BIGQUERY_SERVICE_ACCOUNT_KEY ||
    process.env.BIGQUERY_SERVICE_ACCOUNT_JSON ||
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error(
      "BigQuery service account key env var is set but is not valid JSON (expected a JSON object string).",
    );
  }
}

export function createBigQueryClient(opts: BigQueryClientOptions): BigQuery {
  const sa = getServiceAccountFromEnv();
  if (sa && sa.client_email && sa.private_key) {
    return new BigQuery({
      projectId: opts.projectId,
      credentials: {
        client_email: sa.client_email,
        private_key: sa.private_key,
      },
    });
  }

  // Fallback to default auth (Cloud Run / local gcloud)
  return new BigQuery({ projectId: opts.projectId });
}

export async function ensureDataset(bq: BigQuery, datasetId: string) {
  const dataset = bq.dataset(datasetId);
  const [exists] = await dataset.exists();
  if (!exists) {
    await dataset.create({ location: "EU" }).catch(async (err) => {
      // In case it was created by a concurrent request.
      const [exists2] = await dataset.exists();
      if (!exists2) throw err;
    });
  }
  return dataset;
}
