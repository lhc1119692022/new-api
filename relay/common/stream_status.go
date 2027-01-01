package common

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
)

type StreamEndReason string

const (
	StreamEndReasonNone        StreamEndReason = ""
	StreamEndReasonDone        StreamEndReason = "done"
	StreamEndReasonTimeout     StreamEndReason = "timeout"
	StreamEndReasonClientGone  StreamEndReason = "client_gone"
	StreamEndReasonScannerErr  StreamEndReason = "scanner_error"
	StreamEndReasonHandlerStop StreamEndReason = "handler_stop"
	StreamEndReasonEOF         StreamEndReason = "eof"
	StreamEndReasonPanic       StreamEndReason = "panic"
	StreamEndReasonPingFail    StreamEndReason = "ping_fail"
)

// ResponseOutcome is the protocol-level result of one response, independent of
// how the transport ended. Adaptors mark it from the events they already parse.
type ResponseOutcome string

const (
	ResponseOutcomeUnknown    ResponseOutcome = ""
	ResponseOutcomeCompleted  ResponseOutcome = "completed"
	ResponseOutcomeFailed     ResponseOutcome = "failed"
	ResponseOutcomeIncomplete ResponseOutcome = "incomplete"
	ResponseOutcomeCancelled  ResponseOutcome = "cancelled"
)

const maxStreamErrorEntries = 20

type StreamErrorEntry struct {
	Message   string
	Timestamp time.Time
}

type StreamStatus struct {
	EndReason StreamEndReason
	EndError  error
	endOnce   sync.Once

	mu         sync.Mutex
	Errors     []StreamErrorEntry
	ErrorCount int

	response         ResponseOutcome
	errorCode        string
	errorType        string
	errorStatus      int
	incompleteReason string
	expectsTerminal  bool
	requiresEvent    bool
}

// StreamOutcome holds classification facts only; upstream messages never
// enter it because they may contain credentials or request content.
type StreamOutcome struct {
	EndReason        StreamEndReason
	HasErrors        bool
	ExpectsTerminal  bool
	RequiresEvent    bool
	Response         ResponseOutcome
	ErrorCode        string
	ErrorType        string
	ErrorStatus      int
	IncompleteReason string
}

func NewStreamStatus() *StreamStatus {
	return &StreamStatus{}
}

func (s *StreamStatus) SetEndReason(reason StreamEndReason, err error) {
	if s == nil {
		return
	}
	s.endOnce.Do(func() {
		s.EndReason = reason
		s.EndError = err
	})
}

func (s *StreamStatus) RecordError(msg string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.ErrorCount++
	if len(s.Errors) < maxStreamErrorEntries {
		s.Errors = append(s.Errors, StreamErrorEntry{
			Message:   msg,
			Timestamp: time.Now(),
		})
	}
}

// RequireTerminal declares that the protocol always ends with an explicit
// terminal event, so a stream that ends without one was cut short.
func (s *StreamStatus) RequireTerminal() {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expectsTerminal = true
}

// RequireResponsesTerminal excludes the Chat-compatible [DONE] delimiter:
// only a protocol result can finish a Responses stream.
func (s *StreamStatus) RequireResponsesTerminal() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expectsTerminal, s.requiresEvent = true, true
}

// MarkCompleted, MarkIncomplete and MarkCancelled keep the first terminal seen;
// MarkFailed always wins because an error after completion is still a failure.
func (s *StreamStatus) MarkCompleted() {
	s.markTerminal(ResponseOutcomeCompleted, "")
}

func (s *StreamStatus) MarkIncomplete(reason string) {
	s.markTerminal(ResponseOutcomeIncomplete, reason)
}

func (s *StreamStatus) MarkCancelled() {
	s.markTerminal(ResponseOutcomeCancelled, "")
}

func (s *StreamStatus) markTerminal(outcome ResponseOutcome, incompleteReason string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.response != ResponseOutcomeUnknown {
		return
	}
	s.response = outcome
	s.incompleteReason = incompleteReason
}

// MarkFailed records a protocol failure. Empty details never erase details
// recorded earlier, so a bare error envelope keeps the structured error.
func (s *StreamStatus) MarkFailed(code, errorType string, status int) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.response = ResponseOutcomeFailed
	if code != "" {
		s.errorCode = code
	}
	if errorType != "" {
		s.errorType = errorType
	}
	if status != 0 {
		s.errorStatus = status
	}
}

func (s *StreamStatus) ResponseOutcome() string {
	if s == nil {
		return ""
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return string(s.response)
}

func (s *StreamStatus) ResponseFailed() bool {
	return s.ResponseOutcome() == string(ResponseOutcomeFailed)
}

func (s *StreamStatus) OutcomeSnapshot() StreamOutcome {
	if s == nil {
		return StreamOutcome{}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return StreamOutcome{
		EndReason:        s.EndReason,
		HasErrors:        s.ErrorCount > 0,
		ExpectsTerminal:  s.expectsTerminal,
		RequiresEvent:    s.requiresEvent,
		Response:         s.response,
		ErrorCode:        s.errorCode,
		ErrorType:        s.errorType,
		ErrorStatus:      s.errorStatus,
		IncompleteReason: s.incompleteReason,
	}
}

// MissingTerminal distinguishes a missing protocol result from an explicit
// failure already sent to the client. UpstreamFailure owns transport classification.
func (s *StreamStatus) MissingTerminal() bool {
	outcome := s.OutcomeSnapshot()
	return outcome.ExpectsTerminal && outcome.Response == ResponseOutcomeUnknown
}

func (s *StreamStatus) HasErrors() bool {
	if s == nil {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.ErrorCount > 0
}

func (s *StreamStatus) TotalErrorCount() int {
	if s == nil {
		return 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.ErrorCount
}

func (s *StreamStatus) IsNormalEnd() bool {
	if s == nil {
		return true
	}
	if s.OutcomeSnapshot().EndedWithoutTerminal() {
		return false
	}
	return s.EndReason == StreamEndReasonDone ||
		s.EndReason == StreamEndReasonEOF ||
		s.EndReason == StreamEndReasonHandlerStop
}

// EndedWithoutTerminal checks a clean transport close against the protocol's
// own completion contract. A raw [DONE] is sufficient only for legacy streams.
func (o StreamOutcome) EndedWithoutTerminal() bool {
	return o.ExpectsTerminal && o.Response == ResponseOutcomeUnknown &&
		(o.EndReason == StreamEndReasonEOF || (o.EndReason == StreamEndReasonDone && o.RequiresEvent))
}

// UpstreamFailure reports whether the stream failed due to an upstream/transport
// issue (timeout, scanner error, premature EOF without terminal event, or 5xx/408
// response failure), excluding client disconnects and non-5xx client rejections.
func (s *StreamStatus) UpstreamFailure() (failed bool, isTimeout bool, statusCode int, err error) {
	if s == nil {
		return false, false, 0, nil
	}
	if s.EndReason == StreamEndReasonClientGone {
		return false, false, 0, nil
	}
	outcome := s.OutcomeSnapshot()
	switch outcome.EndReason {
	case StreamEndReasonTimeout:
		err := s.EndError
		if err == nil {
			err = errors.New("upstream stream timed out")
		}
		return true, true, 504, err
	case StreamEndReasonScannerErr, StreamEndReasonPanic, StreamEndReasonPingFail:
		err := s.EndError
		if err == nil {
			err = fmt.Errorf("upstream stream ended abnormally (%s)", s.EndReason)
		}
		return true, false, 502, err
	case StreamEndReasonEOF, StreamEndReasonDone:
		if outcome.EndedWithoutTerminal() {
			err := s.EndError
			if err == nil {
				err = errors.New("upstream stream ended before terminal event")
			}
			return true, false, 502, err
		}
	}
	if outcome.Response == ResponseOutcomeFailed {
		errorStatus, errorCode, errorType := outcome.ErrorStatus, outcome.ErrorCode, outcome.ErrorType
		if errorStatus >= 500 || errorStatus == 408 || errorStatus == 0 {
			status := errorStatus
			if status == 0 {
				status = 502
			}
			isTimeout := status == 504 || status == 408
			msg := "upstream stream response failed"
			if errorCode != "" || errorType != "" {
				msg = fmt.Sprintf("upstream stream response failed (type=%s code=%s)", errorType, errorCode)
			}
			return true, isTimeout, status, errors.New(msg)
		}
	}
	return false, false, 0, nil
}

func (s *StreamStatus) Summary() string {
	if s == nil {
		return "StreamStatus<nil>"
	}
	b := &strings.Builder{}
	fmt.Fprintf(b, "reason=%s", s.EndReason)
	if s.EndError != nil {
		fmt.Fprintf(b, " end_error=%q", s.EndError.Error())
	}
	s.mu.Lock()
	if s.ErrorCount > 0 {
		fmt.Fprintf(b, " soft_errors=%d", s.ErrorCount)
	}
	s.mu.Unlock()
	return b.String()
}
