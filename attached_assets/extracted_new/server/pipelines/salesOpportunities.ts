import type { AppSettings } from "../lib/settings";
import { CommusoftClient } from "../lib/commusoftClient";

export interface MissingFieldEntry {
  field: string;
  endpoint: string;
  httpStatus: number | null;
  reason: string;
}

export interface SalesDataRow {
  site_contact: string | null;
  customer_contact: string | null;
  pipeline: string | null;
  stage: string | null;
  selected_option: string | null;
  total_price: number | null;
  total_profit: number | null;
  reject_reason: string | null;
  cancelled_reason: string | null;
  selected_option_labour_profit: number | null;
  selected_option_labour_profit_margin: number | null;
  selected_option_material_profit: number | null;
  selected_option_material_profit_margin: number | null;
  selected_option_expense_profit: number | null;
  selected_option_expense_profit_margin: number | null;
  selected_option_total_profit: number | null;
  selected_option_profit_margin: number | null;
  selected_add_ons_labour_profit: number | null;
  selected_add_ons_labour_profit_margin: number | null;
  selected_add_ons_material_profit: number | null;
  selected_add_ons_material_profit_margin: number | null;
  selected_add_ons_expense_profit: number | null;
  selected_add_ons_expense_profit_margin: number | null;
  selected_add_ons_total_profit: number | null;
  selected_add_ons_profit_margin: number | null;
  selected_upsells_labour_profit: number | null;
  selected_upsells_labour_profit_margin: number | null;
  selected_upsells_material_profit: number | null;
  selected_upsells_material_profit_margin: number | null;
  selected_upsells_total_profit: number | null;
  selected_upsells_total_profit_margin: number | null;
  total_labour_profit: number | null;
  total_labour_profit_margin: number | null;
  total_material_profit: number | null;
  total_material_profit_margin: number | null;
  total_expense_profit: number | null;
  total_expense_profit_margin: number | null;
  total_cost: number | null;
  total_profit_margin: number | null;
  opportunity_number: string | null;
  status: string | null;
  sales_person: string | null;
  opportunity_template_name: string | null;
  customer_account_number: string | null;
  opportunity_address_account_number: string | null;
  opportunity_created_on_datetime: string | null;
  created_by_user: string | null;
  full_name: string | null;
  email: string | null;
  landline: string | null;
  mobile: string | null;
  customer_address_line_1: string | null;
  town: string | null;
  customer_postcode: string | null;
  customer_account_number_2: string | null;
  latitude: number | null;
  longitude: number | null;
  accounting_integration_reference: string | null;
  advertising_source: string | null;
  extracted_at: string;
}

export interface SalesDataPreviewResult {
  rows: SalesDataRow[];
  stats: {
    totalFetched: number;
    byStatus: Record<string, number>;
    byPipeline: Record<string, number>;
    byStage: Record<string, number>;
    withSelectedOption: number;
    withProfit: number;
  };
  missingFields: MissingFieldEntry[];
  endpointsUsed: string[];
}

function parseNumeric(value: any): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = parseFloat(String(value).replace(/[^0-9.\-]/g, ''));
  return isNaN(num) ? null : num;
}

function parseTimestamp(value: any): string | null {
  if (!value) return null;
  try {
    const d = new Date(value);
    if (!isNaN(d.getTime())) {
      return d.toISOString();
    }
    if (typeof value === 'string' && value.includes('/')) {
      const parts = value.split(/[\s\/]+/);
      if (parts.length >= 3) {
        const [day, month, year] = parts;
        const dateStr = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
        const d2 = new Date(dateStr);
        if (!isNaN(d2.getTime())) return d2.toISOString();
      }
    }
    return null;
  } catch {
    return null;
  }
}

function calculateMargin(profit: number | null, total: number | null): number | null {
  if (profit === null || total === null || total === 0) return null;
  return profit / total;
}

export async function buildSalesDataPreview(
  client: CommusoftClient,
  settings: AppSettings
): Promise<SalesDataPreviewResult> {
  const missingFields: MissingFieldEntry[] = [];
  const endpointsUsed: string[] = [];
  const extractedAt = new Date().toISOString();

  const rejectReasonMap = new Map<number, string>();
  console.log('[SalesData] Fetching rejection reasons from API...');
  endpointsUsed.push('sales/rejectreasons');
  try {
    const rejectReasons = await client.listAll('sales/rejectreasons');
    console.log(`[SalesData] Fetched ${rejectReasons.length} rejection reasons`);
    for (const reason of rejectReasons) {
      const id = reason.id || reason.ID || reason.reasonId;
      const description = reason.description || reason.Description || reason.reason || reason.name || '';
      if (id && description) {
        rejectReasonMap.set(Number(id), String(description));
      }
    }
  } catch (e: any) {
    console.warn(`[SalesData] Failed to fetch rejection reasons: ${e?.message}`);
    missingFields.push({
      field: 'rejection_reasons',
      endpoint: 'sales/rejectreasons',
      httpStatus: e?.status || null,
      reason: e?.message || 'Failed to fetch rejection reasons',
    });
  }

  const userMap = new Map<string, string>();
  console.log('[SalesData] Fetching users for lookup...');
  endpointsUsed.push('users');
  try {
    const users = await client.listAll('users');
    for (const u of users) {
      const id = String(u.id || u.ID || u.userId);
      const name = `${u.Name || u.name || ''} ${u.Surname || u.surname || ''}`.trim();
      if (id && name) {
        userMap.set(id, name);
      }
    }
    console.log(`[SalesData] Built user lookup map with ${userMap.size} users`);
  } catch (e: any) {
    missingFields.push({
      field: 'users',
      endpoint: 'users',
      httpStatus: e?.status || null,
      reason: e?.message || 'Failed to fetch users',
    });
  }

  console.log('[SalesData] Fetching pipelines from API...');
  endpointsUsed.push('pipelines');
  
  let allPipelines: any[] = [];
  try {
    allPipelines = await client.listAll('pipelines');
    console.log(`[SalesData] Fetched ${allPipelines.length} pipelines`);
  } catch (e: any) {
    console.warn(`[SalesData] Failed to fetch pipelines: ${e?.message}`);
    missingFields.push({
      field: 'pipelines',
      endpoint: 'pipelines',
      httpStatus: e?.status || null,
      reason: e?.message || 'Failed to fetch pipelines',
    });
  }

  const pipelineMap = new Map<number, { name: string; stages: any[] }>();
  for (const p of allPipelines) {
    const pipelineId = p.id || p.ID || p.pipelineId;
    const pipelineName = p.name || p.Name || p.pipelineName || `Pipeline ${pipelineId}`;
    const stages = p.stages || p.Stages || [];
    if (pipelineId) {
      pipelineMap.set(Number(pipelineId), { name: pipelineName, stages });
    }
  }

  const allOpportunities: any[] = [];
  
  for (const [pipelineId, pipelineInfo] of Array.from(pipelineMap.entries())) {
    console.log(`[SalesData] Processing pipeline ${pipelineId}: ${pipelineInfo.name}`);
    
    for (const stage of pipelineInfo.stages) {
      const stageId = stage.id || stage.ID || stage.stageId;
      const stageName = stage.name || stage.Name || stage.stageName || `Stage ${stageId}`;
      
      if (!stageId) continue;
      
      const endpoint = `sales/${stageId}/stageopportunities`;
      endpointsUsed.push(endpoint);
      
      try {
        const stageOpps = await client.listAll(endpoint);
        console.log(`[SalesData] Stage ${stageId} (${stageName}): ${stageOpps.length} opportunities`);
        
        for (const opp of stageOpps) {
          allOpportunities.push({
            ...opp,
            _pipelineId: pipelineId,
            _pipelineName: pipelineInfo.name,
            _stageId: stageId,
            _stageName: stageName,
          });
        }
      } catch (e: any) {
        console.warn(`[SalesData] Failed to fetch stage ${stageId}: ${e?.message}`);
      }
    }
  }

  if (allOpportunities.length === 0) {
    console.log('[SalesData] No opportunities found from pipelines, trying direct opportunities endpoint...');
    endpointsUsed.push('opportunities');
    try {
      const directOpps = await client.listAll('opportunities');
      console.log(`[SalesData] Fetched ${directOpps.length} from opportunities endpoint`);
      allOpportunities.push(...directOpps);
    } catch (e: any) {
      console.warn(`[SalesData] Failed to fetch opportunities: ${e?.message}`);
    }
  }

  if (allOpportunities.length === 0) {
    console.log('[SalesData] Trying salesopportunities endpoint...');
    endpointsUsed.push('salesopportunities');
    try {
      const salesOpps = await client.listAll('salesopportunities');
      console.log(`[SalesData] Fetched ${salesOpps.length} from salesopportunities endpoint`);
      allOpportunities.push(...salesOpps);
    } catch (e: any) {
      console.warn(`[SalesData] Failed to fetch salesopportunities: ${e?.message}`);
    }
  }

  console.log(`[SalesData] Total opportunities to process: ${allOpportunities.length}`);

  const rows: SalesDataRow[] = [];
  const stats = {
    totalFetched: allOpportunities.length,
    byStatus: {} as Record<string, number>,
    byPipeline: {} as Record<string, number>,
    byStage: {} as Record<string, number>,
    withSelectedOption: 0,
    withProfit: 0,
  };

  for (const opp of allOpportunities) {
    const oppId = opp.id || opp.ID || opp.opportunityId;
    
    let oppDetails: any = {};
    let proposalSummary: any = {};
    let proposalOptions: any[] = [];
    let additions: any[] = [];

    if (oppId) {
      try {
        const detailsEndpoint = `opportunitydetails/${oppId}`;
        endpointsUsed.push(detailsEndpoint);
        oppDetails = await client.get(detailsEndpoint) || {};
      } catch (e: any) {
        console.warn(`[SalesData] Failed to fetch details for opp ${oppId}: ${e?.message}`);
      }

      try {
        const summaryEndpoint = `sales/${oppId}/proposalsummary`;
        endpointsUsed.push(summaryEndpoint);
        proposalSummary = await client.get(summaryEndpoint) || {};
      } catch (e: any) {
      }

      try {
        const optionsEndpoint = `sales/${oppId}/proposaloptions`;
        endpointsUsed.push(optionsEndpoint);
        const optionsResult = await client.listAll(optionsEndpoint);
        proposalOptions = Array.isArray(optionsResult) ? optionsResult : [];
      } catch (e: any) {
      }

      try {
        const additionsEndpoint = `sales/${oppId}/additions`;
        endpointsUsed.push(additionsEndpoint);
        const additionsResult = await client.listAll(additionsEndpoint);
        additions = Array.isArray(additionsResult) ? additionsResult : [];
      } catch (e: any) {
      }
    }

    const merged = { ...opp, ...oppDetails };
    
    const selectedOption = proposalOptions.find((o: any) => o.selected || o.isSelected) || proposalOptions[0];
    const selectedAddons = additions.filter((a: any) => a.type === 'addon' && (a.selected || a.isSelected));
    const selectedUpsells = additions.filter((a: any) => a.type === 'upsell' && (a.selected || a.isSelected));

    const pipelineName = merged._pipelineName || merged.pipelineName || merged.pipeline || null;
    const stageName = merged._stageName || merged.stageName || merged.stage || null;
    const status = merged.status || merged.Status || null;
    
    let rejectReason: string | null = null;
    let cancelledReason: string | null = null;
    
    const rejectReasonId = merged.rejectReasonId || merged.rejectReason?.id;
    const cancelReasonId = merged.cancelReasonId || merged.cancelledReasonId;
    
    if (rejectReasonId && rejectReasonMap.has(Number(rejectReasonId))) {
      rejectReason = rejectReasonMap.get(Number(rejectReasonId)) || null;
    } else {
      rejectReason = merged.rejectReason?.description || merged.rejectReasonText || null;
    }
    
    if (cancelReasonId && rejectReasonMap.has(Number(cancelReasonId))) {
      cancelledReason = rejectReasonMap.get(Number(cancelReasonId)) || null;
    } else {
      cancelledReason = merged.cancelledReason?.description || merged.cancelReasonText || null;
    }

    const totalPrice = parseNumeric(proposalSummary.totalPrice || merged.totalPrice || merged.total);
    const totalCost = parseNumeric(proposalSummary.totalCost || merged.totalCost);
    const totalProfit = parseNumeric(proposalSummary.totalProfit || merged.totalProfit);
    
    const selOptLabourProfit = parseNumeric(selectedOption?.labourProfit);
    const selOptMaterialProfit = parseNumeric(selectedOption?.materialProfit);
    const selOptExpenseProfit = parseNumeric(selectedOption?.expenseProfit);
    const selOptTotalProfit = parseNumeric(selectedOption?.totalProfit || selectedOption?.profit);
    const selOptTotalPrice = parseNumeric(selectedOption?.totalPrice || selectedOption?.price);
    
    const totalAddonsLabourProfit = selectedAddons.reduce((sum: number, a: any) => sum + (parseNumeric(a.labourProfit) || 0), 0);
    const totalAddonsMaterialProfit = selectedAddons.reduce((sum: number, a: any) => sum + (parseNumeric(a.materialProfit) || 0), 0);
    const totalAddonsExpenseProfit = selectedAddons.reduce((sum: number, a: any) => sum + (parseNumeric(a.expenseProfit) || 0), 0);
    const totalAddonsTotalProfit = selectedAddons.reduce((sum: number, a: any) => sum + (parseNumeric(a.totalProfit) || 0), 0);
    const totalAddonsPrice = selectedAddons.reduce((sum: number, a: any) => sum + (parseNumeric(a.totalPrice || a.price) || 0), 0);
    
    const totalUpsellsLabourProfit = selectedUpsells.reduce((sum: number, a: any) => sum + (parseNumeric(a.labourProfit) || 0), 0);
    const totalUpsellsMaterialProfit = selectedUpsells.reduce((sum: number, a: any) => sum + (parseNumeric(a.materialProfit) || 0), 0);
    const totalUpsellsTotalProfit = selectedUpsells.reduce((sum: number, a: any) => sum + (parseNumeric(a.totalProfit) || 0), 0);
    const totalUpsellsPrice = selectedUpsells.reduce((sum: number, a: any) => sum + (parseNumeric(a.totalPrice || a.price) || 0), 0);

    const createdByUserId = merged.createdBy || merged.createdByUserId;
    const createdByUser = createdByUserId && userMap.has(String(createdByUserId)) 
      ? userMap.get(String(createdByUserId)) 
      : merged.createdByUserName || null;
    
    const salesPersonId = merged.salesPerson || merged.salesPersonId || merged.assignedTo;
    const salesPerson = salesPersonId && userMap.has(String(salesPersonId))
      ? userMap.get(String(salesPersonId))
      : merged.salesPersonName || null;

    const row: SalesDataRow = {
      site_contact: merged.siteContact || merged.siteContactName || null,
      customer_contact: merged.customerContact || merged.contactName || null,
      pipeline: pipelineName,
      stage: stageName,
      selected_option: selectedOption?.name || selectedOption?.optionName || null,
      total_price: totalPrice,
      total_profit: totalProfit,
      reject_reason: rejectReason,
      cancelled_reason: cancelledReason,
      selected_option_labour_profit: selOptLabourProfit,
      selected_option_labour_profit_margin: calculateMargin(selOptLabourProfit, selOptTotalPrice),
      selected_option_material_profit: selOptMaterialProfit,
      selected_option_material_profit_margin: calculateMargin(selOptMaterialProfit, selOptTotalPrice),
      selected_option_expense_profit: selOptExpenseProfit,
      selected_option_expense_profit_margin: calculateMargin(selOptExpenseProfit, selOptTotalPrice),
      selected_option_total_profit: selOptTotalProfit,
      selected_option_profit_margin: calculateMargin(selOptTotalProfit, selOptTotalPrice),
      selected_add_ons_labour_profit: totalAddonsLabourProfit || null,
      selected_add_ons_labour_profit_margin: calculateMargin(totalAddonsLabourProfit, totalAddonsPrice),
      selected_add_ons_material_profit: totalAddonsMaterialProfit || null,
      selected_add_ons_material_profit_margin: calculateMargin(totalAddonsMaterialProfit, totalAddonsPrice),
      selected_add_ons_expense_profit: totalAddonsExpenseProfit || null,
      selected_add_ons_expense_profit_margin: calculateMargin(totalAddonsExpenseProfit, totalAddonsPrice),
      selected_add_ons_total_profit: totalAddonsTotalProfit || null,
      selected_add_ons_profit_margin: calculateMargin(totalAddonsTotalProfit, totalAddonsPrice),
      selected_upsells_labour_profit: totalUpsellsLabourProfit || null,
      selected_upsells_labour_profit_margin: calculateMargin(totalUpsellsLabourProfit, totalUpsellsPrice),
      selected_upsells_material_profit: totalUpsellsMaterialProfit || null,
      selected_upsells_material_profit_margin: calculateMargin(totalUpsellsMaterialProfit, totalUpsellsPrice),
      selected_upsells_total_profit: totalUpsellsTotalProfit || null,
      selected_upsells_total_profit_margin: calculateMargin(totalUpsellsTotalProfit, totalUpsellsPrice),
      total_labour_profit: parseNumeric(merged.totalLabourProfit),
      total_labour_profit_margin: calculateMargin(parseNumeric(merged.totalLabourProfit), totalPrice),
      total_material_profit: parseNumeric(merged.totalMaterialProfit),
      total_material_profit_margin: calculateMargin(parseNumeric(merged.totalMaterialProfit), totalPrice),
      total_expense_profit: parseNumeric(merged.totalExpenseProfit),
      total_expense_profit_margin: calculateMargin(parseNumeric(merged.totalExpenseProfit), totalPrice),
      total_cost: totalCost,
      total_profit_margin: calculateMargin(totalProfit, totalPrice),
      opportunity_number: merged.opportunityNumber || merged.number || String(oppId),
      status: status,
      sales_person: salesPerson,
      opportunity_template_name: merged.templateName || merged.opportunityTemplateName || null,
      customer_account_number: merged.customerAccountNumber || merged.customerId || null,
      opportunity_address_account_number: merged.opportunityAddressAccountNumber || merged.propertyId || null,
      opportunity_created_on_datetime: parseTimestamp(merged.createdOn || merged.createdAt || merged.dateCreated),
      created_by_user: createdByUser,
      full_name: merged.fullName || merged.customerName || null,
      email: merged.email || merged.customerEmail || null,
      landline: merged.landline || merged.telephone || null,
      mobile: merged.mobile || merged.mobileNumber || null,
      customer_address_line_1: merged.customerAddressLine1 || merged.addressLine1 || null,
      town: merged.town || merged.city || null,
      customer_postcode: merged.customerPostcode || merged.postcode || null,
      customer_account_number_2: merged.customerAccountNumber2 || merged.secondaryCustomerAccountNumber || null,
      latitude: parseNumeric(merged.latitude || merged.lat),
      longitude: parseNumeric(merged.longitude || merged.lng),
      accounting_integration_reference: merged.accountingIntegrationReference || null,
      advertising_source: merged.advertisingSource || merged.source || null,
      extracted_at: extractedAt,
    };

    rows.push(row);

    if (status) stats.byStatus[status] = (stats.byStatus[status] || 0) + 1;
    if (pipelineName) stats.byPipeline[pipelineName] = (stats.byPipeline[pipelineName] || 0) + 1;
    if (stageName) stats.byStage[stageName] = (stats.byStage[stageName] || 0) + 1;
    if (row.selected_option) stats.withSelectedOption++;
    if (row.total_profit !== null) stats.withProfit++;
  }

  console.log(`[SalesData] Preview complete: ${rows.length} opportunities`);
  console.log(`[SalesData] Status breakdown: ${JSON.stringify(stats.byStatus)}`);
  console.log(`[SalesData] Pipeline breakdown: ${JSON.stringify(stats.byPipeline)}`);

  return {
    rows,
    stats,
    missingFields,
    endpointsUsed: Array.from(new Set(endpointsUsed)),
  };
}

export const SALES_DATA_BIGQUERY_SCHEMA = [
  { name: "site_contact", type: "STRING", mode: "NULLABLE" },
  { name: "customer_contact", type: "STRING", mode: "NULLABLE" },
  { name: "pipeline", type: "STRING", mode: "NULLABLE" },
  { name: "stage", type: "STRING", mode: "NULLABLE" },
  { name: "selected_option", type: "STRING", mode: "NULLABLE" },
  { name: "total_price", type: "FLOAT64", mode: "NULLABLE" },
  { name: "total_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "reject_reason", type: "STRING", mode: "NULLABLE" },
  { name: "cancelled_reason", type: "STRING", mode: "NULLABLE" },
  { name: "selected_option_labour_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_option_labour_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_option_material_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_option_material_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_option_expense_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_option_expense_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_option_total_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_option_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_add_ons_labour_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_add_ons_labour_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_add_ons_material_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_add_ons_material_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_add_ons_expense_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_add_ons_expense_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_add_ons_total_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_add_ons_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_upsells_labour_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_upsells_labour_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_upsells_material_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_upsells_material_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_upsells_total_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "selected_upsells_total_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "total_labour_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "total_labour_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "total_material_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "total_material_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "total_expense_profit", type: "FLOAT64", mode: "NULLABLE" },
  { name: "total_expense_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "total_cost", type: "FLOAT64", mode: "NULLABLE" },
  { name: "total_profit_margin", type: "FLOAT64", mode: "NULLABLE" },
  { name: "opportunity_number", type: "STRING", mode: "NULLABLE" },
  { name: "status", type: "STRING", mode: "NULLABLE" },
  { name: "sales_person", type: "STRING", mode: "NULLABLE" },
  { name: "opportunity_template_name", type: "STRING", mode: "NULLABLE" },
  { name: "customer_account_number", type: "STRING", mode: "NULLABLE" },
  { name: "opportunity_address_account_number", type: "STRING", mode: "NULLABLE" },
  { name: "opportunity_created_on_datetime", type: "TIMESTAMP", mode: "NULLABLE" },
  { name: "created_by_user", type: "STRING", mode: "NULLABLE" },
  { name: "full_name", type: "STRING", mode: "NULLABLE" },
  { name: "email", type: "STRING", mode: "NULLABLE" },
  { name: "landline", type: "STRING", mode: "NULLABLE" },
  { name: "mobile", type: "STRING", mode: "NULLABLE" },
  { name: "customer_address_line_1", type: "STRING", mode: "NULLABLE" },
  { name: "town", type: "STRING", mode: "NULLABLE" },
  { name: "customer_postcode", type: "STRING", mode: "NULLABLE" },
  { name: "customer_account_number_2", type: "STRING", mode: "NULLABLE" },
  { name: "latitude", type: "FLOAT64", mode: "NULLABLE" },
  { name: "longitude", type: "FLOAT64", mode: "NULLABLE" },
  { name: "accounting_integration_reference", type: "STRING", mode: "NULLABLE" },
  { name: "advertising_source", type: "STRING", mode: "NULLABLE" },
  { name: "extracted_at", type: "TIMESTAMP", mode: "NULLABLE" },
];

export async function probeSalesEndpoints(client: CommusoftClient): Promise<{
  endpoint: string;
  status: 'available' | 'missing' | 'error';
  notes: string;
}[]> {
  const endpoints = [
    { path: 'pipelines', description: 'Sales pipelines' },
    { path: 'sales/rejectreasons', description: 'Reject reasons' },
    { path: 'opportunities', description: 'Opportunities list' },
    { path: 'salesopportunities', description: 'Sales opportunities' },
    { path: 'users', description: 'Users for lookup' },
    { path: 'advertisingtypes', description: 'Advertising sources' },
  ];

  const results = [];
  
  for (const ep of endpoints) {
    try {
      const data = await client.listAll(ep.path);
      results.push({
        endpoint: ep.path,
        status: 'available' as const,
        notes: `${data.length} records - ${ep.description}`,
      });
    } catch (e: any) {
      const status = e?.status;
      if (status === 404) {
        results.push({
          endpoint: ep.path,
          status: 'missing' as const,
          notes: `404 Not Found - ${ep.description}`,
        });
      } else {
        results.push({
          endpoint: ep.path,
          status: 'error' as const,
          notes: `${e?.message || 'Unknown error'} - ${ep.description}`,
        });
      }
    }
  }

  return results;
}

export async function getSampleOpportunity(
  client: CommusoftClient,
  opportunityId: number
): Promise<{
  opportunityId: number;
  details: any;
  proposalSummary: any;
  proposalOptions: any;
  additions: any;
  assembledRow: SalesDataRow | null;
  errors: string[];
}> {
  const errors: string[] = [];
  let details: any = null;
  let proposalSummary: any = null;
  let proposalOptions: any = null;
  let additions: any = null;

  try {
    details = await client.get(`opportunitydetails/${opportunityId}`);
  } catch (e: any) {
    errors.push(`opportunitydetails: ${e?.message || 'Failed'}`);
  }

  try {
    proposalSummary = await client.get(`sales/${opportunityId}/proposalsummary`);
  } catch (e: any) {
    errors.push(`proposalsummary: ${e?.message || 'Failed'}`);
  }

  try {
    proposalOptions = await client.listAll(`sales/${opportunityId}/proposaloptions`);
  } catch (e: any) {
    errors.push(`proposaloptions: ${e?.message || 'Failed'}`);
  }

  try {
    additions = await client.listAll(`sales/${opportunityId}/additions`);
  } catch (e: any) {
    errors.push(`additions: ${e?.message || 'Failed'}`);
  }

  return {
    opportunityId,
    details,
    proposalSummary,
    proposalOptions,
    additions,
    assembledRow: null,
    errors,
  };
}
