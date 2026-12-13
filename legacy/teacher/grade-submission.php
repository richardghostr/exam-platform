<?php
require_once __DIR__ . '/../includes/guard.php';
require_area('teacher');
require_once '../includes/db.php';
require_once '../includes/functions.php';
require_once '../includes/grading.php';

grading_handle($conn, 'finalize');
