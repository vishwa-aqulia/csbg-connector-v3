import { google } from "googleapis";
import fs from "fs/promises";
import path from "path";

const CSV_FILES = [
  "Users.csv",
  "Settings_ShiftSchedules.csv",
  "MappingSkills.csv",
  "Settings_Skills.csv",
];

function getServiceAccountJson(): any | null {
  const raw = process.env.GOOGLE_DRIVE_CREDENTIALS_JSON;
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    console.warn("[GoogleDrive] GOOGLE_DRIVE_CREDENTIALS_JSON is set but is not valid JSON");
    return null;
  }
}

export function getGoogleDriveServiceAccountEmail(): string | null {
  const json = getServiceAccountJson();
  return json?.client_email ?? null;
}

export function hasGoogleDriveCredentials(): boolean {
  return Boolean(getServiceAccountJson());
}

async function getDriveClient() {
  const json = getServiceAccountJson();
  if (!json) {
    throw new Error(
      "GOOGLE_DRIVE_CREDENTIALS_JSON secret is not set. Add a Google service account JSON to this secret and share your Drive folder with its client_email."
    );
  }

  const auth = new google.auth.GoogleAuth({
    credentials: json,
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
  });

  return google.drive({ version: "v3", auth });
}

export async function syncCsvFilesFromDrive(folderId: string): Promise<{
  synced: string[];
  missing: string[];
  errors: string[];
}> {
  const drive = await getDriveClient();
  const synced: string[] = [];
  const missing: string[] = [];
  const errors: string[] = [];

  await fs.mkdir(".data", { recursive: true });

  for (const fileName of CSV_FILES) {
    try {
      const listRes = await drive.files.list({
        q: `'${folderId}' in parents and name = '${fileName}' and trashed = false`,
        fields: "files(id, name, modifiedTime)",
        orderBy: "modifiedTime desc",
        pageSize: 1,
      });

      const files = listRes.data.files ?? [];
      if (files.length === 0) {
        console.warn(`[GoogleDrive] File not found in folder: ${fileName}`);
        missing.push(fileName);
        continue;
      }

      const fileId = files[0].id!;
      console.log(`[GoogleDrive] Downloading ${fileName} (id=${fileId})`);

      const dlRes = await drive.files.get(
        { fileId, alt: "media" },
        { responseType: "arraybuffer" }
      );

      const content = Buffer.from(dlRes.data as ArrayBuffer);
      const destPath = path.join(".data", fileName);
      await fs.writeFile(destPath, content);

      console.log(`[GoogleDrive] Saved ${fileName} (${content.length} bytes) → ${destPath}`);
      synced.push(fileName);
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.error(`[GoogleDrive] Error downloading ${fileName}: ${msg}`);
      errors.push(`${fileName}: ${msg.slice(0, 200)}`);
    }
  }

  return { synced, missing, errors };
}

export async function testDriveConnection(folderId: string): Promise<{
  success: boolean;
  folderName?: string;
  filesFound: string[];
  error?: string;
}> {
  try {
    const drive = await getDriveClient();

    const folderRes = await drive.files.get({
      fileId: folderId,
      fields: "id, name, mimeType",
    });

    const folderName = folderRes.data.name ?? folderId;

    const listRes = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false`,
      fields: "files(name)",
      pageSize: 50,
    });

    const allFiles = (listRes.data.files ?? []).map((f) => f.name ?? "");
    const csvFilesFound = allFiles.filter((n) => CSV_FILES.includes(n));

    return {
      success: true,
      folderName,
      filesFound: csvFilesFound,
    };
  } catch (err: any) {
    return {
      success: false,
      filesFound: [],
      error: err?.message || String(err),
    };
  }
}
