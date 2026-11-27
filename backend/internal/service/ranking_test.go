package service

import (
	"testing"

	"github.com/google/uuid"
)

func TestCursorRoundTrip(t *testing.T) {
	id := uuid.New()
	cursor := FormatCursor(12345, id)

	score, parsedID, ok := ParseCursor(cursor)
	if !ok {
		t.Fatal("ParseCursor() reported invalid for a generated cursor")
	}
	if score != 12345 || parsedID != id {
		t.Fatalf("ParseCursor() = (%d, %s), want (12345, %s)", score, parsedID, id)
	}
}

func TestParseCursorInvalid(t *testing.T) {
	for _, cursor := range []string{"", "garbage", "1:not-a-uuid", "not-a-score:" + uuid.NewString()} {
		if _, _, ok := ParseCursor(cursor); ok {
			t.Fatalf("ParseCursor(%q) unexpectedly succeeded", cursor)
		}
	}
}
