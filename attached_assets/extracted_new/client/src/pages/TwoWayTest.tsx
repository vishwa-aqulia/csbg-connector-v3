import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { Search, Send, RefreshCw, AlertTriangle } from "lucide-react";

interface DiaryEvent {
  diary_id: number;
  job_id: number;
  property_id: number | null;
  engineer_id: number;
  engineer_name: string;
  start: string;
  end: string;
  description: string;
  uuid?: string;
  locked: boolean;
}

interface Engineer {
  id: number;
  name: string;
}

export default function TwoWayTest() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [jobNumber, setJobNumber] = useState("");
  const [searchedJobNumber, setSearchedJobNumber] = useState<string | null>(null);
  const [editedEvent, setEditedEvent] = useState<DiaryEvent | null>(null);

  const { data: engineers = [] } = useQuery<Engineer[]>({
    queryKey: ["/api/engineers"],
    queryFn: async () => {
      const res = await fetch("/api/engineers");
      if (!res.ok) throw new Error("Failed to fetch engineers");
      return res.json();
    },
  });

  const { data: diaryEvent, isLoading, error, refetch } = useQuery<DiaryEvent>({
    queryKey: ["/api/diary-event-by-job", searchedJobNumber],
    queryFn: async () => {
      if (!searchedJobNumber) throw new Error("No job number");
      const res = await fetch(`/api/diary-event-by-job/${searchedJobNumber}`);
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to fetch diary event");
      }
      return res.json();
    },
    enabled: !!searchedJobNumber,
  });

  const pushMutation = useMutation({
    mutationFn: async (event: DiaryEvent) => {
      const res = await fetch(`/api/diary-event-by-job/${event.diary_id}/push`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engineer_id: event.engineer_id,
          start: event.start,
          end: event.end,
          description: event.description,
          uuid: event.uuid,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to push update");
      }
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Success",
        description: "Diary event updated in Commusoft",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/diary-event-by-job", searchedJobNumber] });
      setEditedEvent(null);
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleSearch = () => {
    if (jobNumber.trim()) {
      setSearchedJobNumber(jobNumber.trim());
      setEditedEvent(null);
    }
  };

  const handleEdit = (event: DiaryEvent) => {
    setEditedEvent({ ...event });
  };

  const handlePush = () => {
    if (editedEvent) {
      pushMutation.mutate(editedEvent);
    }
  };

  const currentEvent = editedEvent || diaryEvent;

  return (
    <div className="space-y-6" data-testid="two-way-test-page">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">2 Way Sync Test</h2>
        <p className="text-muted-foreground">
          Test pushing diary event changes back to Commusoft
        </p>
      </div>

      <div className="p-4 bg-yellow-500/10 border border-yellow-500/20 rounded-lg">
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-yellow-600 mt-0.5" />
          <div>
            <h3 className="font-semibold text-yellow-700">API Limitation Notice</h3>
            <p className="text-sm text-yellow-600 mt-1">
              The Commusoft v1 API currently does not support updating diary events via PUT requests. 
              The <code className="bg-yellow-500/20 px-1 rounded">diaryevents</code> endpoint returns 
              "Event not found" for all update attempts. This functionality may require a different 
              API version or Commusoft support assistance.
            </p>
          </div>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Lookup Diary Event</CardTitle>
          <CardDescription>
            Enter a Commusoft job number to fetch the associated diary event
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex gap-4 items-end">
            <div className="flex-1">
              <Label htmlFor="job-number">Job Number</Label>
              <Input
                id="job-number"
                data-testid="input-job-number"
                placeholder="Enter job number (e.g., 38750)"
                value={jobNumber}
                onChange={(e) => setJobNumber(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSearch()}
              />
            </div>
            <Button onClick={handleSearch} disabled={!jobNumber.trim() || isLoading} data-testid="button-search">
              <Search className="mr-2 h-4 w-4" />
              {isLoading ? "Searching..." : "Search"}
            </Button>
          </div>

          {error && (
            <div className="mt-4 p-4 bg-destructive/10 border border-destructive/20 rounded-lg flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-4 w-4" />
              <span>{(error as Error).message}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {currentEvent && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Diary Event Details</CardTitle>
                <CardDescription>
                  Job #{currentEvent.job_id} - {currentEvent.description}
                </CardDescription>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditedEvent(null);
                    refetch();
                  }}
                  data-testid="button-refresh"
                >
                  <RefreshCw className="mr-2 h-4 w-4" />
                  Refresh
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {currentEvent.locked && (
              <div className="mb-4 p-3 bg-yellow-500/10 border border-yellow-500/20 rounded-lg flex items-center gap-2 text-yellow-600">
                <AlertTriangle className="h-4 w-4" />
                <span>This event is locked in Commusoft and cannot be modified</span>
              </div>
            )}

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Field</TableHead>
                  <TableHead>Current Value</TableHead>
                  <TableHead>New Value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="font-medium">Diary ID</TableCell>
                  <TableCell>{diaryEvent?.diary_id}</TableCell>
                  <TableCell className="text-muted-foreground">(read-only)</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">Property ID</TableCell>
                  <TableCell>{diaryEvent?.property_id ?? 'N/A'}</TableCell>
                  <TableCell className="text-muted-foreground">(read-only)</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">Event Title</TableCell>
                  <TableCell>{diaryEvent?.description ?? 'N/A'}</TableCell>
                  <TableCell className="text-muted-foreground">(read-only)</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">Engineer</TableCell>
                  <TableCell>{diaryEvent?.engineer_name} (ID: {diaryEvent?.engineer_id})</TableCell>
                  <TableCell>
                    <Select
                      value={String(editedEvent?.engineer_id || diaryEvent?.engineer_id)}
                      onValueChange={(value) => {
                        const eng = engineers.find((e) => e.id === Number(value));
                        if (eng) {
                          const base = editedEvent || diaryEvent;
                          if (base) {
                            setEditedEvent({
                              ...base,
                              engineer_id: eng.id,
                              engineer_name: eng.name,
                            });
                          }
                        }
                      }}
                      disabled={currentEvent.locked}
                    >
                      <SelectTrigger className="w-[200px]" data-testid="select-engineer">
                        <SelectValue placeholder="Select engineer" />
                      </SelectTrigger>
                      <SelectContent>
                        {engineers.map((eng) => (
                          <SelectItem key={eng.id} value={String(eng.id)}>
                            {eng.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">Start Time</TableCell>
                  <TableCell>{diaryEvent?.start}</TableCell>
                  <TableCell>
                    <Input
                      type="datetime-local"
                      data-testid="input-start-time"
                      value={editedEvent?.start?.replace(" ", "T").slice(0, 16) || diaryEvent?.start?.replace(" ", "T").slice(0, 16) || ""}
                      onChange={(e) => {
                        const base = editedEvent || diaryEvent;
                        if (base) {
                          setEditedEvent({
                            ...base,
                            start: e.target.value.replace("T", " ") + ":00",
                          });
                        }
                      }}
                      disabled={currentEvent.locked}
                      className="w-[200px]"
                    />
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">End Time</TableCell>
                  <TableCell>{diaryEvent?.end}</TableCell>
                  <TableCell>
                    <Input
                      type="datetime-local"
                      data-testid="input-end-time"
                      value={editedEvent?.end?.replace(" ", "T").slice(0, 16) || diaryEvent?.end?.replace(" ", "T").slice(0, 16) || ""}
                      onChange={(e) => {
                        const base = editedEvent || diaryEvent;
                        if (base) {
                          setEditedEvent({
                            ...base,
                            end: e.target.value.replace("T", " ") + ":00",
                          });
                        }
                      }}
                      disabled={currentEvent.locked}
                      className="w-[200px]"
                    />
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>

            <div className="mt-6 flex justify-end gap-4">
              {editedEvent && (
                <Button
                  variant="outline"
                  onClick={() => setEditedEvent(null)}
                  data-testid="button-cancel"
                >
                  Cancel Changes
                </Button>
              )}
              <Button
                onClick={handlePush}
                disabled={!editedEvent || currentEvent.locked || pushMutation.isPending}
                data-testid="button-push"
              >
                <Send className="mr-2 h-4 w-4" />
                {pushMutation.isPending ? "Pushing..." : "Push to Commusoft"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
