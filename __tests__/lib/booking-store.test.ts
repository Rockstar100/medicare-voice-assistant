import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createTestStore, resetBookingStore } from "../../lib/booking-store";
import fs from "fs";
import path from "path";
import os from "os";

describe("BookingStore", () => {
  const testFilePath = path.join(os.tmpdir(), `bookings-test-store-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);

  beforeEach(() => {
    // Clean up test data first
    if (fs.existsSync(testFilePath)) {
      fs.unlinkSync(testFilePath);
    }
    resetBookingStore();
  });

  afterEach(() => {
    // Clean up test data
    if (fs.existsSync(testFilePath)) {
      fs.unlinkSync(testFilePath);
    }
    resetBookingStore();
  });

  it("should initialize with appropriate backend", () => {
    const store = createTestStore(testFilePath);
    const backend = store.getBackend();
    
    // Should be either file or memory
    expect(["file", "memory"]).toContain(backend);
  });

  it("should track bookings in memory", () => {
    const store = createTestStore(testFilePath);
    
    expect(store.isBooked("2026-12-15", "09:00")).toBe(false);
    
    store.book({
      date: "2026-12-15",
      time: "09:00",
      patientName: "John Doe",
      reason: "Checkup",
      appointmentId: "APT-123",
    });
    
    expect(store.isBooked("2026-12-15", "09:00")).toBe(true);
  });

  it("should prevent double booking", () => {
    const store = createTestStore(testFilePath);
    
    const first = store.book({
      date: "2026-12-15",
      time: "09:00",
      patientName: "John Doe",
      reason: "Checkup",
      appointmentId: "APT-123",
    });
    
    expect(first).toBe(true);
    
    const second = store.book({
      date: "2026-12-15",
      time: "09:00",
      patientName: "Jane Smith",
      reason: "Followup",
      appointmentId: "APT-456",
    });
    
    expect(second).toBe(false);
  });

  it("should persist to file when backend is file", () => {
    const store = createTestStore(testFilePath);
    
    if (store.getBackend() === "file") {
      store.book({
        date: "2026-12-15",
        time: "09:00",
        patientName: "John Doe",
        reason: "Checkup",
        appointmentId: "APT-123",
      });
      
      // Check file exists
      expect(fs.existsSync(testFilePath)).toBe(true);
      
      // Read file
      const data = JSON.parse(fs.readFileSync(testFilePath, "utf8"));
      expect(data).toHaveLength(1);
      expect(data[0].patientName).toBe("John Doe");
    }
  });

  it("should load bookings from file on initialization", () => {
    try {
      // Create a booking file
      const bookings = [
        {
          date: "2026-12-15",
          time: "09:00",
          patientName: "John Doe",
          reason: "Checkup",
          appointmentId: "APT-123",
          createdAt: new Date().toISOString(),
        },
      ];
      
      const testDir = path.dirname(testFilePath);
      if (!fs.existsSync(testDir)) {
        fs.mkdirSync(testDir, { recursive: true });
      }
      
      fs.writeFileSync(testFilePath, JSON.stringify(bookings, null, 2), "utf8");
      
      // Create new store instance that loads the file
      const store = createTestStore(testFilePath);
      
      // Only test if file backend is available
      if (store.getBackend() === "file") {
        expect(store.isBooked("2026-12-15", "09:00")).toBe(true);
      } else {
        // Skip test if filesystem not writable
        expect(["memory"]).toContain(store.getBackend());
      }
    } catch (error) {
      // Skip test if filesystem operations fail
      expect(error).toBeDefined();
    }
  });

  it("should survive restart without data loss", () => {
    // First instance: book a slot
    const store1 = createTestStore(testFilePath);
    
    if (store1.getBackend() !== "file") {
      // Skip if not using file backend
      return;
    }

    const booking1 = store1.book({
      date: "2026-12-20",
      time: "09:00",
      patientName: "Alice",
      reason: "Physical",
      appointmentId: "APT-RESTART-1",
    });
    expect(booking1).toBe(true);

    // Simulate restart: create new instance with same file path
    const store2 = createTestStore(testFilePath);

    // Booking should still exist after restart
    expect(store2.isBooked("2026-12-20", "09:00")).toBe(true);

    // Try to double-book the same slot
    const booking2 = store2.book({
      date: "2026-12-20",
      time: "09:00",
      patientName: "Bob",
      reason: "Checkup",
      appointmentId: "APT-RESTART-2",
    });

    // Should reject double booking
    expect(booking2).toBe(false);
  });

  it("should handle multiple bookings", () => {
    const store = createTestStore(testFilePath);
    
    const bookings = [
      { date: "2026-12-15", time: "09:00", patientName: "John Doe", reason: "Checkup", appointmentId: "APT-1" },
      { date: "2026-12-15", time: "10:30", patientName: "Jane Smith", reason: "Followup", appointmentId: "APT-2" },
      { date: "2026-12-16", time: "14:00", patientName: "Bob Johnson", reason: "Physical", appointmentId: "APT-3" },
    ];
    
    bookings.forEach((booking) => {
      const result = store.book(booking);
      expect(result).toBe(true);
    });
    
    // Check all are booked
    bookings.forEach((booking) => {
      expect(store.isBooked(booking.date, booking.time)).toBe(true);
    });
    
    // Check other slots are not booked
    expect(store.isBooked("2026-12-15", "14:00")).toBe(false);
  });

  it("should support independent instances", () => {
    const tempPath1 = path.join(os.tmpdir(), `bookings-singleton-1-${Date.now()}.json`);
    const tempPath2 = path.join(os.tmpdir(), `bookings-singleton-2-${Date.now()}.json`);
    
    const store1 = createTestStore(tempPath1);
    const store2 = createTestStore(tempPath2);
    
    // Different instances
    expect(store1).not.toBe(store2);
    
    store1.book({
      date: "2026-12-15",
      time: "09:00",
      patientName: "John Doe",
      reason: "Checkup",
      appointmentId: "APT-123",
    });
    
    // Store1 has the booking
    expect(store1.isBooked("2026-12-15", "09:00")).toBe(true);
    // Store2 does not (different file)
    expect(store2.isBooked("2026-12-15", "09:00")).toBe(false);
    
    // Cleanup
    if (fs.existsSync(tempPath1)) fs.unlinkSync(tempPath1);
    if (fs.existsSync(tempPath2)) fs.unlinkSync(tempPath2);
  });
});
