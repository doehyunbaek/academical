export const defaultCalendars = [
  { id: "teaching", name: "Teaching", color: "#1a73e8", builtIn: true },
  { id: "research", name: "Research", color: "#188038", builtIn: true },
  { id: "deadlines", name: "Deadlines", color: "#d93025", builtIn: true },
  { id: "personal", name: "Personal", color: "#9334e6", builtIn: true },
  { id: "tasks", name: "Tasks", color: "#f9ab00", builtIn: true },
];

function weekday(key) {
  return new Date(key + 'T00:00:00Z').getUTCDay();
}

export function doesEventStartOnDate(event, dateKey) {
  const repeat = event.repeat ?? "none";
  if ((event.excludedDates ?? []).includes(dateKey)) return false;
  if (dateKey < event.date) return false;
  if (event.repeatUntil && dateKey > event.repeatUntil) return false;
  if (repeat === "none") return event.date === dateKey;
  if (repeat === "daily") return true;
  if (repeat === "weekly") return weekday(dateKey) === weekday(event.date);
  if (repeat === "weekdays") return weekday(dateKey) >= 1 && weekday(dateKey) <= 5;
  return event.date === dateKey;
}
