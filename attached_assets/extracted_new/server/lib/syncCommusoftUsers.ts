import { db } from '../storage';
import { commusoftUsers, dataAlerts, commusoftShiftSchedules } from '@shared/schema';
import { CommusoftClient } from './commusoftClient';
import type { AppSettings } from './settings';
import { eq, and } from 'drizzle-orm';
import { lookupPostcodeByAddress } from './postcodeLookup';

function getAny(obj: any, keys: string[]): any {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
  }
  return null;
}

function asBool(v: any): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return v.toLowerCase() === 'true' || v === '1';
  return false;
}

export interface SyncResult {
  usersProcessed: number;
  usersUpdated: number;
  usersInserted: number;
  shiftChangesDetected: number;
  alertsCreated: number;
  errors: string[];
}

export async function syncCommusoftUsersFromAPI(
  settings: AppSettings,
  client: CommusoftClient
): Promise<SyncResult> {
  const result: SyncResult = {
    usersProcessed: 0,
    usersUpdated: 0,
    usersInserted: 0,
    shiftChangesDetected: 0,
    alertsCreated: 0,
    errors: [],
  };

  console.log('[SyncUsers] Fetching users from Commusoft API...');
  const users = await client.listAll(settings.commusoft.endpoints.users);
  console.log(`[SyncUsers] Fetched ${users.length} users from API`);

  for (const u of users) {
    try {
      const id = getAny(u, ['id', 'ID', 'Id']);
      if (!id) continue;

      const name = String(getAny(u, ['name', 'Name', 'FirstName']) ?? '').trim();
      const surname = String(getAny(u, ['surname', 'Surname', 'LastName']) ?? '').trim();
      const email = String(getAny(u, ['email', 'Email']) ?? '').trim() || null;
      const addressLine1 = String(getAny(u, ['addressline1', 'AddressLine1', 'address_line1']) ?? '').trim() || null;
      const addressLine2 = String(getAny(u, ['addressline2', 'AddressLine2', 'address_line2']) ?? '').trim() || null;
      const addressLine3 = String(getAny(u, ['addressline3', 'AddressLine3', 'address_line3']) ?? '').trim() || null;
      const town = String(getAny(u, ['town', 'Town', 'City']) ?? '').trim() || null;
      const county = String(getAny(u, ['county', 'County']) ?? '').trim() || null;
      const postcode = String(getAny(u, ['postcode', 'Postcode', 'PostCode', 'post_code', 'zip', 'Zip']) ?? '').trim() || null;
      const mobile = String(getAny(u, ['mobile', 'Mobile']) ?? '').trim() || null;
      const telephone = String(getAny(u, ['telephone', 'Telephone', 'Phone']) ?? '').trim() || null;
      const userType = String(getAny(u, ['usertype', 'UserType', 'user_type']) ?? '').trim() || null;
      const status = String(getAny(u, ['status', 'Status']) ?? '').trim() || null;
      
      const shiftObj = getAny(u, ['settingsengineershiftid', 'SettingsEngineerShiftId']);
      const engineerShiftId = shiftObj && typeof shiftObj === 'object' ? getAny(shiftObj, ['id', 'ID', 'Id']) : null;
      
      const appearOnDiary = asBool(getAny(u, ['appearondiary', 'AppearOnDiary', 'Appear_On_Diary']));
      const suspended = asBool(getAny(u, ['suspended', 'Suspended']));
      const deleted = asBool(getAny(u, ['deleted', 'Deleted']));

      const existing = await db.select({ id: commusoftUsers.id }).from(commusoftUsers).where(eq(commusoftUsers.id, id));

      if (existing.length > 0) {
        const existingUser = await db.select().from(commusoftUsers).where(eq(commusoftUsers.id, id));
        const existingPostcode = existingUser[0]?.postcode;
        const existingShiftId = existingUser[0]?.engineerShiftId;
        
        // Detect shift ID change
        if (engineerShiftId !== null && existingShiftId !== null && engineerShiftId !== existingShiftId && appearOnDiary) {
          result.shiftChangesDetected++;
          
          // Check if we have schedule data for the new shift
          const hasScheduleData = await db.select({ id: commusoftShiftSchedules.id })
            .from(commusoftShiftSchedules)
            .where(eq(commusoftShiftSchedules.shiftId, engineerShiftId))
            .limit(1);
          
          if (hasScheduleData.length === 0) {
            // Create alert - we don't have schedule data for this shift
            const shiftObj = getAny(u, ['settingsengineershiftid', 'SettingsEngineerShiftId']);
            const shiftName = shiftObj && typeof shiftObj === 'object' ? getAny(shiftObj, ['name', 'Name', 'shift_name']) : null;
            
            await db.insert(dataAlerts).values({
              alertType: 'shift_schedule_missing',
              entityType: 'user',
              entityId: id,
              entityName: `${name} ${surname}`,
              message: `Shift changed to "${shiftName || 'Unknown'}" (ID: ${engineerShiftId}) but schedule times are not available from the API.`,
              details: {
                previousShiftId: existingShiftId,
                newShiftId: engineerShiftId,
                newShiftName: shiftName,
                apiLastModified: getAny(u, ['lastmodifieddatetime', 'LastModifiedDateTime']),
              },
              status: 'pending',
            });
            result.alertsCreated++;
            console.log(`[SyncUsers] ALERT: ${name} ${surname} shift changed from ${existingShiftId} to ${engineerShiftId}, but no schedule data available`);
          } else {
            console.log(`[SyncUsers] Shift change detected for ${name} ${surname}: ${existingShiftId} -> ${engineerShiftId} (schedule data exists)`);
          }
        }
        
        await db.update(commusoftUsers)
          .set({
            name,
            surname,
            email,
            addressLine1,
            addressLine2,
            addressLine3,
            town,
            county,
            postcode: postcode || existingPostcode || null,
            mobile,
            telephone,
            userType,
            status,
            engineerShiftId,
            appearOnDiary,
            suspended,
            deleted,
            rawData: u,
            updatedAt: new Date(),
          })
          .where(eq(commusoftUsers.id, id));
        result.usersUpdated++;
      } else {
        await db.insert(commusoftUsers).values({
          id,
          name,
          surname,
          email,
          addressLine1,
          addressLine2,
          addressLine3,
          town,
          county,
          postcode,
          mobile,
          telephone,
          userType,
          status,
          engineerShiftId,
          appearOnDiary,
          suspended,
          deleted,
          rawData: u,
          updatedAt: new Date(),
        });
        result.usersInserted++;
      }
      result.usersProcessed++;
    } catch (e: any) {
      result.errors.push(`User ${getAny(u, ['id', 'ID'])}: ${e?.message || String(e)}`);
    }
  }

  console.log(`[SyncUsers] Sync complete: ${result.usersProcessed} processed, ${result.usersUpdated} updated, ${result.usersInserted} inserted`);
  
  // Auto-enrich missing postcodes for active engineers
  console.log('[SyncUsers] Checking for engineers with missing postcodes...');
  const engineersWithMissingPostcodes = await db.select()
    .from(commusoftUsers)
    .where(eq(commusoftUsers.postcode, ''));
    
  const nullPostcodeEngineers = await db.select()
    .from(commusoftUsers);
  
  const missingPostcodes = nullPostcodeEngineers.filter(e => 
    e.appearOnDiary && !e.suspended && !e.deleted && !e.postcode && e.addressLine1 && e.town
  );
  
  if (missingPostcodes.length > 0) {
    console.log(`[SyncUsers] Found ${missingPostcodes.length} engineers with missing postcodes, attempting lookup...`);
    
    for (const eng of missingPostcodes) {
      try {
        await new Promise(r => setTimeout(r, 150)); // Rate limit
        const lookupResult = await lookupPostcodeByAddress(
          eng.addressLine1!,
          eng.town!,
          eng.county
        );
        
        if (lookupResult.success && lookupResult.postcode) {
          await db.update(commusoftUsers)
            .set({ postcode: lookupResult.postcode, updatedAt: new Date() })
            .where(eq(commusoftUsers.id, eng.id));
          console.log(`[SyncUsers] Enriched postcode for ${eng.name} ${eng.surname}: ${lookupResult.postcode}`);
          (result as any).postcodesEnriched = ((result as any).postcodesEnriched || 0) + 1;
        } else {
          console.log(`[SyncUsers] Could not find postcode for ${eng.name} ${eng.surname}: ${lookupResult.error}`);
        }
      } catch (e: any) {
        console.error(`[SyncUsers] Postcode lookup error for ${eng.name} ${eng.surname}: ${e?.message}`);
      }
    }
  }
  
  return result;
}
