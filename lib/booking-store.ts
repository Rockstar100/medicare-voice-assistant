/**
 * Booking persistence layer with graceful fallback:
 * 1. JSON file (data/bookings.json, or BOOKINGS_FILE) when the filesystem is writable
 * 2. Memory-only when the filesystem is read-only
 */

import fs from "fs";
import path from "path";
import { resetBookingSessions } from "./booking-sessions";

interface BookingRecord {
  date: string;
  time: string;
  patientName: string;
  reason: string;
  appointmentId: string;
  createdAt: string;
}

type StorageBackend = "file" | "memory";

class BookingStore {
  private backend: StorageBackend = "memory";
  private memoryStore = new Set<string>();
  private filePath: string;
  private warningLogged = false;

  constructor(filePath?: string) {
    // Allow override via constructor or env var, default to data/bookings.json
    this.filePath = filePath || 
      process.env.BOOKINGS_FILE || 
      path.join(process.cwd(), "data", "bookings.json");
    this.initializeBackend();
  }

  private initializeBackend() {
    // Try file-based storage
    try {
      const dataDir = path.dirname(this.filePath);
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }

      // Load existing bookings first (before testing write access)
      this.loadFromFile();

      // Test write access non-destructively with a temp file
      const tempFile = path.join(dataDir, `.bookings.tmp.${Date.now()}`);
      fs.writeFileSync(tempFile, "{}", "utf8");
      fs.unlinkSync(tempFile);
      
      this.backend = "file";
    } catch {
      // Filesystem is read-only or not writable (serverless)
      this.backend = "memory";
      if (!this.warningLogged) {
        console.warn("Booking persistence: Using memory-only storage (filesystem not writable). Bookings will not persist across restarts.");
        this.warningLogged = true;
      }
    }
  }

  private getSlotKey(date: string, time: string): string {
    return `${date}|${time}`;
  }

  private loadFromFile() {
    try {
      if (fs.existsSync(this.filePath)) {
        const data = fs.readFileSync(this.filePath, "utf8");
        const bookings: BookingRecord[] = JSON.parse(data);
        this.memoryStore.clear();
        bookings.forEach((booking) => {
          this.memoryStore.add(this.getSlotKey(booking.date, booking.time));
        });
      }
    } catch (error) {
      console.error("Failed to load bookings from file:", error);
    }
  }

  private saveToFile(bookings: BookingRecord[]) {
    if (this.backend !== "file") return;

    try {
      // Atomic write: temp file + rename
      const tempFile = `${this.filePath}.tmp.${Date.now()}`;
      fs.writeFileSync(tempFile, JSON.stringify(bookings, null, 2), "utf8");
      fs.renameSync(tempFile, this.filePath);
    } catch (error) {
      console.error("Failed to save bookings to file:", error);
    }
  }

  private getAllBookings(): BookingRecord[] {
    if (this.backend !== "file") return [];

    try {
      if (fs.existsSync(this.filePath)) {
        const data = fs.readFileSync(this.filePath, "utf8");
        return JSON.parse(data);
      }
    } catch (error) {
      console.error("Failed to read bookings:", error);
    }
    return [];
  }

  isBooked(date: string, time: string): boolean {
    return this.memoryStore.has(this.getSlotKey(date, time));
  }

  book(booking: Omit<BookingRecord, "createdAt">): boolean {
    const slotKey = this.getSlotKey(booking.date, booking.time);

    if (this.memoryStore.has(slotKey)) {
      return false; // Already booked
    }

    // Add to memory
    this.memoryStore.add(slotKey);

    // Persist to file if using file backend
    if (this.backend === "file") {
      const allBookings = this.getAllBookings();
      allBookings.push({
        ...booking,
        createdAt: new Date().toISOString(),
      });
      this.saveToFile(allBookings);
    }

    return true;
  }

  getBackend(): StorageBackend {
    return this.backend;
  }
}

// Singleton instance
let storeInstance: BookingStore | null = null;

export function getBookingStore(filePath?: string): BookingStore {
  if (!storeInstance) {
    storeInstance = new BookingStore(filePath);
  }
  return storeInstance;
}

// For testing
export function resetBookingStore(): void {
  storeInstance = null;
  resetBookingSessions();
}

// For testing: create an isolated store with custom path
export function createTestStore(filePath?: string): BookingStore {
  return new BookingStore(filePath);
}
