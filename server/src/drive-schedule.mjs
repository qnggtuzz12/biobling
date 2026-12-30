// The minute heartbeat also handles permissions and manual commands.
// Apply the daily interval to folder discovery, not to work already queued.
export const driveScanDay=24*60*60*1000;
export function driveScanDue(row,now){
  if(row.due===0)return true; // new link or explicit rescan
  if(!(row.due<=now))return false;
  if(row.cursor>0)return true; // next page of the same public folder scan
  // Also cover schedules saved before the move from five minutes to one day.
  return row.lastScan==null||now>=row.lastScan+driveScanDay;
}
