import '../widgets/blocks.dart';

/// Display text for values the API returns. Wording only: which moves and actions are allowed
/// always comes from the server (for example a task's `can.nextStatuses`).
abstract final class Labels {
  static const taskStatus = {
    'open': ('Open', Tone.navy),
    'in_progress': ('In progress', Tone.teal),
    'blocked': ('Blocked', Tone.amber),
    'completed': ('Completed', Tone.neutral),
    'cancelled': ('Cancelled', Tone.neutral),
  };

  static const taskAction = {
    'open': 'Reopen',
    'in_progress': 'Start',
    'blocked': 'Mark blocked',
    'completed': 'Complete',
    'cancelled': 'Cancel task',
  };

  static const priority = {
    'low': ('Low', Tone.neutral),
    'medium': ('Medium', Tone.navy),
    'high': ('High', Tone.amber),
    'urgent': ('Urgent', Tone.red),
  };

  static const incidentCategory = {
    'allergy_incident': 'Allergy incident',
    'suspected_exposure': 'Possible exposure',
    'near_miss': 'Near miss',
    'cafeteria': 'Cafeteria',
    'other': 'Other',
    'emergency_response': 'Emergency response',
  };

  static const incidentStatus = {
    'active': ('Emergency active', Tone.red),
    'ended': ('Waiting for report', Tone.amber),
    'signed': ('Report signed', Tone.teal),
  };

  static const eventType = {
    'started': 'Emergency mode started',
    'epinephrine_given': 'Epinephrine given',
    'emergency_services_called': 'Emergency services called',
    'family_contacted': 'Family contacted',
    'nurse_arrived': 'Nurse arrived',
    'handover': 'Handed over',
    'note': 'Note',
    'correction': 'Correction',
    'ended': 'Emergency mode ended',
  };

  /// Must never say a food is "safe" (same wording as the web app and server).
  static const cafeteriaDecision = {
    'no_allergen_identified': 'No listed allergen found in the reviewed information',
    'potential_allergen': 'Potential allergen — do not serve to affected students',
    'further_verification': 'Needs further verification before serving',
    'unable_to_determine': 'Unable to determine from the information available',
    'escalated_to_nurse': 'Escalated to the school nurse',
  };

  static const reviewStatus = {
    'ready_for_review': ('Needs review', Tone.amber),
    'confirmed': ('Confirmed', Tone.navy),
    'decided': ('Decided', Tone.teal),
    'escalated': ('Escalated', Tone.red),
  };

  static const trainingStatus = {
    'not_started': ('Not started', Tone.amber),
    'in_progress': ('In progress', Tone.navy),
    'completed': ('Completed', Tone.teal),
    'expiring': ('Renew soon', Tone.amber),
    'expired': ('Expired', Tone.red),
    'overdue': ('Overdue', Tone.red),
  };

  static const questionStatus = {
    // Family plan questions.
    'waiting': ('Waiting for the nurse', Tone.amber),
    'answered': ('Answered', Tone.teal),
    'closed': ('Closed', Tone.neutral),
    // Staff plan assistant.
    'private_draft': ('Not sent — unreviewed draft', Tone.indigo),
    'submitted': ('With the nurse', Tone.amber),
    'approved': ('Reviewed by the nurse', Tone.teal),
    'rejected': ('Not approved by the nurse', Tone.red),
  };

  static (String, Tone) of(Map<String, (String, Tone)> map, String key) =>
      map[key] ?? (key.replaceAll('_', ' '), Tone.neutral);
}
